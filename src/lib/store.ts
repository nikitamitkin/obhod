import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { ApiError, call } from './api'
import type { Added, Draft, Mark, Obj, Op, User } from './types'

interface SyncResponse {
  acked: string[]
  rejected: { op: string; reason: string }[]
  marks: Mark[]
  added: Added[]
  serverTime: number
  /** приходят, только если координатор поправил лист «Объекты» */
  objects?: Obj[]
  objVer?: string
}

interface BootResponse {
  user: User
  objects: Obj[]
  objVer: string
  marks: Mark[]
  added: Added[]
  serverTime: number
}

type SyncState = 'idle' | 'syncing' | 'offline' | 'error'

interface State {
  token: string
  user: User | null
  objects: Obj[]
  /** отпечаток списка объектов на сервере: другой отпечаток значит, что координатор поправил лист «Объекты» */
  objVer: string
  marks: Mark[]
  added: Added[]
  queue: Op[]
  lastSync: number
  syncState: SyncState
  rejectedCount: number
  authExpired: boolean
  drafts: Record<string, Draft>
  /** неотправленные отметки волонтёров, которые вышли без сети: уходят с их собственным токеном */
  parked: Parked[]
  /** логины, которые уже входили на этом телефоне: под ними можно войти и без сети */
  accounts: Record<string, Account>
  setDraft: (card: string, d: Draft | null) => void
  login: (token: string, user: User, pin?: string) => Promise<void>
  loginOffline: (login: string, pin: string) => Promise<'ok' | 'unknown' | 'wrong' | 'expired'>
  bootstrap: () => Promise<void>
  sync: () => Promise<void>
  enqueue: (op: Op) => void
  logout: () => void
}

export interface Parked {
  token: string
  login: string
  label: string
  role: string
  ops: Op[]
}
interface Account extends User {
  token: string
  hash: string
}

/** Отпечаток PIN для входа без сети: сам PIN в телефоне не хранится. */
async function pinHash(login: string, pin: string): Promise<string> {
  if (!globalThis.crypto?.subtle) return ''
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`obhod|${login}|${pin}`))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Отправляет отметки вышедших волонтёров с их токенами. Возвращает, сколько отметок ушло. */
async function flushParked(get: () => State, set: (p: Partial<State> | ((s: State) => Partial<State>)) => void): Promise<number> {
  let sent = 0
  for (const p of get().parked) {
    try {
      const r = await call<SyncResponse>({ action: 'sync', token: p.token, ops: p.ops.slice(0, 50) })
      const done = new Set([...r.acked, ...r.rejected.map((x) => x.op)])
      sent += done.size
      set((s) => ({
        parked: s.parked.map((x) => (x.token === p.token ? { ...x, ops: x.ops.filter((o) => !done.has(o.op)) } : x)).filter((x) => x.ops.length),
        rejectedCount: s.rejectedCount + r.rejected.length,
      }))
    } catch {
      return sent // сети нет: попробуем в следующий раз
    }
  }
  return sent
}

let inFlight: Promise<void> | null = null

export const useStore = create<State>()(
  persist(
    (set, get) => {
      /** очередь текущего волонтёра откладывается с его токеном */
      const park = (s: State): Parked[] => (s.queue.length && s.user ? [...s.parked, { token: s.token, login: s.user.login, label: s.user.label, role: s.user.role, ops: s.queue }] : s.parked)
      /** вход: чужая очередь откладывается, свои отложенные отметки возвращаются в очередь */
      const adopt = (token: string, user: User) => {
        const s = get()
        if (s.user && s.user.login !== user.login) set({ queue: [], parked: park(s) })
        const mine = get().parked.filter((p) => p.login === user.login)
        if (mine.length) set((x) => ({ queue: [...mine.flatMap((p) => p.ops), ...x.queue], parked: x.parked.filter((p) => p.login !== user.login) }))
        set({ token, user, authExpired: false })
      }
      return {
      token: '',
      user: null,
      objects: [],
      objVer: '',
      marks: [],
      added: [],
      queue: [],
      lastSync: 0,
      syncState: 'idle',
      rejectedCount: 0,
      authExpired: false,
      drafts: {},
      parked: [],
      accounts: {},

      setDraft(card, d) {
        set((s) => {
          const drafts = { ...s.drafts }
          if (d) drafts[card] = d
          else delete drafts[card]
          return { drafts }
        })
      },

      async login(token, user, pin) {
        adopt(token, user)
        if (pin) {
          const hash = await pinHash(user.login, pin)
          if (hash) set((s) => ({ accounts: { ...s.accounts, [user.login]: { ...user, token, hash } } }))
        }
        await get().bootstrap()
      },

      async loginOffline(login, pin) {
        const a = get().accounts[login]
        if (!a || !a.hash) return 'unknown'
        if ((await pinHash(login, pin)) !== a.hash) return 'wrong'
        if (Number(a.token.split('|')[1]) < Date.now()) return 'expired'
        adopt(a.token, { login: a.login, label: a.label, role: a.role })
        return 'ok'
      },

      async bootstrap() {
        const r = await call<BootResponse>({ action: 'bootstrap', token: get().token })
        set({ user: r.user, objects: r.objects, objVer: r.objVer || '', marks: r.marks, added: r.added, lastSync: Date.now(), syncState: 'idle' })
        if (get().queue.length) await get().sync()
      },

      sync() {
        if (inFlight) return inFlight
        const { token } = get()
        if (!token) return get().parked.length ? flushParked(get, set).then(() => undefined) : Promise.resolve()
        inFlight = (async () => {
          const batch = get().queue.slice(0, 50)
          set({ syncState: 'syncing' })
          try {
            const r = await call<SyncResponse>({ action: 'sync', token, ops: batch, objVer: get().objVer })
            const done = new Set([...r.acked, ...r.rejected.map((x) => x.op)])
            set((s) => ({
              queue: s.queue.filter((o) => !done.has(o.op)),
              marks: r.marks,
              added: r.added,
              lastSync: Date.now(),
              syncState: 'idle',
              rejectedCount: s.rejectedCount + r.rejected.length,
              ...(r.objects?.length ? { objects: r.objects, objVer: r.objVer || '' } : {}),
            }))
          } catch (e) {
            if (e instanceof ApiError && e.code === 'auth') set({ authExpired: true, syncState: 'error' })
            else set({ syncState: e instanceof ApiError && e.code === 'network' ? 'offline' : 'error' })
          }
        })().finally(() => {
          inFlight = null
        })
        return inFlight.then(async () => {
          if (get().syncState !== 'idle') return
          // отметки вышедших волонтёров; после отправки обновляем список, чтобы их было видно как отправленные
          if (get().parked.length && (await flushParked(get, set))) await get().sync()
          // в очереди осталось больше одной пачки
          else if (get().queue.length) await get().sync()
        })
      },

      enqueue(op) {
        set((s) => ({ queue: [...s.queue, op] }))
        void get().sync()
      },

      logout() {
        // список объектов и отметки остаются в телефоне: следующий волонтёр пары сможет войти и без сети
        set({ token: '', user: null, queue: [], authExpired: false, drafts: {}, parked: park(get()) })
      },
    }
    },
    {
      name: 'obhod-v1',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        token: s.token,
        user: s.user,
        objects: s.objects,
        objVer: s.objVer,
        marks: s.marks,
        added: s.added,
        queue: s.queue,
        lastSync: s.lastSync,
        drafts: s.drafts,
        parked: s.parked,
        accounts: s.accounts,
      }),
    },
  ),
)
