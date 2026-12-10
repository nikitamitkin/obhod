import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { ApiError, call } from './api'
import type { Added, Mark, Obj, Op, User } from './types'

interface SyncResponse {
  acked: string[]
  rejected: { op: string; reason: string }[]
  marks: Mark[]
  added: Added[]
  serverTime: number
}

interface BootResponse {
  user: User
  objects: Obj[]
  marks: Mark[]
  added: Added[]
  serverTime: number
}

type SyncState = 'idle' | 'syncing' | 'offline' | 'error'

interface State {
  token: string
  user: User | null
  objects: Obj[]
  marks: Mark[]
  added: Added[]
  queue: Op[]
  lastSync: number
  syncState: SyncState
  rejectedCount: number
  authExpired: boolean
  login: (token: string, user: User) => Promise<void>
  bootstrap: () => Promise<void>
  sync: () => Promise<void>
  enqueue: (op: Op) => void
  logout: () => void
}

let inFlight: Promise<void> | null = null

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      token: '',
      user: null,
      objects: [],
      marks: [],
      added: [],
      queue: [],
      lastSync: 0,
      syncState: 'idle',
      rejectedCount: 0,
      authExpired: false,

      async login(token, user) {
        const prev = get().user
        // другой логин на том же телефоне: чужие неотправленные отметки не переносим
        if (prev && prev.login !== user.login) set({ queue: [], marks: [], added: [] })
        set({ token, user, authExpired: false })
        await get().bootstrap()
      },

      async bootstrap() {
        const r = await call<BootResponse>({ action: 'bootstrap', token: get().token })
        set({ user: r.user, objects: r.objects, marks: r.marks, added: r.added, lastSync: Date.now(), syncState: 'idle' })
        if (get().queue.length) await get().sync()
      },

      sync() {
        if (inFlight) return inFlight
        const { token } = get()
        if (!token) return Promise.resolve()
        inFlight = (async () => {
          const batch = get().queue.slice(0, 50)
          set({ syncState: 'syncing' })
          try {
            const r = await call<SyncResponse>({ action: 'sync', token, ops: batch })
            const done = new Set([...r.acked, ...r.rejected.map((x) => x.op)])
            set((s) => ({
              queue: s.queue.filter((o) => !done.has(o.op)),
              marks: r.marks,
              added: r.added,
              lastSync: Date.now(),
              syncState: 'idle',
              rejectedCount: s.rejectedCount + r.rejected.length,
            }))
          } catch (e) {
            if (e instanceof ApiError && e.code === 'auth') set({ authExpired: true, syncState: 'error' })
            else set({ syncState: e instanceof ApiError && e.code === 'network' ? 'offline' : 'error' })
          }
        })().finally(() => {
          inFlight = null
        })
        return inFlight.then(async () => {
          // в очереди осталось больше одной пачки
          if (get().syncState === 'idle' && get().queue.length) await get().sync()
        })
      },

      enqueue(op) {
        set((s) => ({ queue: [...s.queue, op] }))
        void get().sync()
      },

      logout() {
        set({ token: '', user: null, objects: [], marks: [], added: [], queue: [], lastSync: 0, authExpired: false })
      },
    }),
    {
      name: 'obhod-v1',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        token: s.token,
        user: s.user,
        objects: s.objects,
        marks: s.marks,
        added: s.added,
        queue: s.queue,
        lastSync: s.lastSync,
      }),
    },
  ),
)
