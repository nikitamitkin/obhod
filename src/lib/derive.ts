import { RETAIL, RETAIL_CODE } from './kinds'
import type { Added, Card, CardState, Mark, Obj, Op, Slot, User } from './types'

export function buildCards(objects: Obj[], city: string): Card[] {
  const map = new Map<string, Card>()
  for (const o of objects) {
    if (o.city !== city) continue
    let c = map.get(o.card)
    if (!c) {
      c = { id: o.card, city, order: o.order, address: o.address, name: o.name, byPoint: o.byPoint, lat: o.lat, lon: o.lon, rows: [], slots: [] }
      map.set(o.card, c)
    }
    c.rows.push(o)
    c.byPoint = c.byPoint || o.byPoint
  }
  for (const c of map.values()) c.slots = slotsOf(c)
  return [...map.values()].sort((a, b) => a.order - b.order)
}

/** Магазин или кафе: спрашиваем все четыре вида торговли и питания, чтобы найти и лишние, и пропущенные. */
export function slotsOf(card: Pick<Card, 'id' | 'rows'>): Slot[] {
  const retail = card.rows.some((r) => RETAIL.includes(r.kind))
  const out: Slot[] = []
  if (retail) {
    for (const k of RETAIL) {
      const r = card.rows.find((x) => x.kind === k)
      out.push({ id: r?.id ?? `${card.id}:${RETAIL_CODE[k]}`, kind: k, type: r?.type ?? '', listed: Boolean(r), retail: true })
    }
  }
  for (const r of card.rows) if (!retail || !RETAIL.includes(r.kind)) out.push({ id: r.id, kind: r.kind, type: r.type, listed: true, retail: false })
  return out
}

/** Отметки сервера плюс ещё не отправленные из очереди телефона. */
export function effectiveMarks(marks: Mark[], queue: Op[], user: User | null): Mark[] {
  const known = new Set(marks.map((m) => m.op))
  const out = [...marks]
  for (const op of queue) {
    if (op.type !== 'mark' || known.has(op.op)) continue
    for (const it of op.items) {
      out.push({
        op: op.op,
        ts: op.ts,
        login: user?.login || '',
        label: user?.label || '',
        id: it.id,
        card: op.card,
        status: it.status,
        comment: op.comment,
        fixName: op.fixName,
        fixAddress: op.fixAddress,
        pending: true,
      })
    }
  }
  return out
}

/** Отметки с учётом очереди этого волонтёра и отложенных отметок тех, кто вышел на этом телефоне без сети. */
export function phoneMarks(marks: Mark[], queue: Op[], user: User | null, parked: { login: string; label: string; role: string; ops: Op[] }[]): Mark[] {
  let out = effectiveMarks(marks, queue, user)
  for (const p of parked) out = effectiveMarks(out, p.ops, { login: p.login, label: p.label, role: p.role })
  return out
}

export function phoneAdded(added: Added[], queue: Op[], user: User | null, parked: { login: string; label: string; role: string; ops: Op[] }[]): Added[] {
  let out = effectiveAdded(added, queue, user)
  for (const p of parked) out = effectiveAdded(out, p.ops, { login: p.login, label: p.label, role: p.role })
  return out
}

export function effectiveAdded(added: Added[], queue: Op[], user: User | null): Added[] {
  const byId = new Map(added.map((a) => [a.id, { ...a }]))
  const known = new Set(added.map((a) => a.op))
  for (const op of queue) {
    if (known.has(op.op)) continue
    if (op.type === 'add') {
      const prev = byId.get(op.id)
      byId.set(op.id, {
        op: op.op,
        ts: op.ts,
        login: prev?.login || user?.login || '',
        label: prev?.label || user?.label || '',
        id: op.id,
        city: op.city,
        kind: op.kind,
        type: op.objType,
        name: op.name,
        address: op.address,
        lat: op.lat,
        lon: op.lon,
        comment: op.comment,
        deleted: false,
        pending: true,
      })
    } else if (op.type === 'remove') {
      const prev = byId.get(op.id)
      if (prev) byId.set(op.id, { ...prev, deleted: true, pending: true })
    }
  }
  return [...byId.values()].filter((a) => !a.deleted).sort((a, b) => a.ts - b.ts)
}

export function latestByRow(marks: Mark[]): Map<string, Mark> {
  const out = new Map<string, Mark>()
  for (const m of marks) {
    const prev = out.get(m.id)
    if (!prev || m.ts >= prev.ts) out.set(m.id, m)
  }
  return out
}

export function cardState(card: Card, latest: Map<string, Mark>): CardState {
  const st = card.slots.map((r) => latest.get(r.id)?.status)
  if (st.every((s) => !s)) return 'todo'
  if (st.some((s) => !s)) return 'partial'
  if (st.some((s) => s === 'не определить')) return 'unknown'
  if (st.every((s) => s === 'нет')) return 'no'
  return 'yes' // объект на месте; в магазине «нет» по части строк — обычное дело
}

export const isDone = (s: CardState) => s !== 'todo' && s !== 'partial'

/** Улица из адреса «Троицкий проспект, 52к1» → «Троицкий проспект». */
export function streetOf(address: string): string {
  const first = address.split(' / ')[0]
  const i = first.lastIndexOf(',')
  return (i > 0 ? first.slice(0, i) : first).trim()
}
