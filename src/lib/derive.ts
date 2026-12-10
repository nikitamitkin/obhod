import type { Added, Card, CardState, Mark, Obj, Op, User } from './types'

export function buildCards(objects: Obj[], city: string): Card[] {
  const map = new Map<string, Card>()
  for (const o of objects) {
    if (o.city !== city) continue
    let c = map.get(o.card)
    if (!c) {
      c = { id: o.card, city, order: o.order, address: o.address, name: o.name, byPoint: o.byPoint, lat: o.lat, lon: o.lon, rows: [] }
      map.set(o.card, c)
    }
    c.rows.push(o)
    c.byPoint = c.byPoint || o.byPoint
  }
  return [...map.values()].sort((a, b) => a.order - b.order)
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
  const st = card.rows.map((r) => latest.get(r.id)?.status)
  if (st.every((s) => !s)) return 'todo'
  if (st.some((s) => !s)) return 'partial'
  if (st.some((s) => s === 'не определить')) return 'unknown'
  if (st.every((s) => s === 'есть')) return 'yes'
  if (st.every((s) => s === 'нет')) return 'no'
  return 'mixed'
}

export const isDone = (s: CardState) => s !== 'todo' && s !== 'partial'

/** Улица из адреса «Троицкий проспект, 52к1» → «Троицкий проспект». */
export function streetOf(address: string): string {
  const first = address.split(' / ')[0]
  const i = first.lastIndexOf(',')
  return (i > 0 ? first.slice(0, i) : first).trim()
}
