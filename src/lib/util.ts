export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12)
}

export function shortId(): string {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let s = ''
  for (let i = 0; i < 5; i++) s += a[Math.floor(Math.random() * a.length)]
  return s
}

const fmt = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const fmtTime = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' })

export function when(ts: number): string {
  const d = new Date(ts)
  const today = new Date()
  if (d.toDateString() === today.toDateString()) return fmtTime.format(d)
  return fmt.format(d).replace(',', '')
}

export const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim()

const TR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
}

/**
 * Ключ поиска: всё переводится в латиницу, номера домов приводятся к одному виду.
 * «Советов 22», «д. 7», «7 к1», «22c1», «romashka» находят «Советов, 22», «7к1», «22с1», «Ромашка».
 */
export function searchKey(s: string): string {
  return norm(s)
    .replace(/[,.;:()«»"'/№]+/g, ' ')
    .replace(/(\d+)\s*(?:корпус|корп|к|k)\s*(\d+)/g, '$1k$2')
    .replace(/(\d+)\s*(?:строение|стр|с|c)\s*(\d+)/g, '$1s$2')
    .replace(/(^|\s)(?:д|дом|ул|улица|пр|пр-т|проспект|пер|переулок)(?=\s|$)/g, ' ')
    .replace(/[а-я]/g, (ch) => TR[ch] ?? ch)
    .replace(/kh/g, 'h')
    .replace(/ts/g, 'c')
    .replace(/[wx]/g, (ch) => (ch === 'w' ? 'v' : 'ks'))
    .replace(/j/g, 'i')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Все слова запроса должны быть началами слов текста, в любом порядке. */
export function matches(hay: string, query: string): boolean {
  const q = searchKey(query)
  if (!q) return true
  const words = searchKey(hay).split(/[\s-]+/)
  return q.split(' ').every((t) => words.some((w) => w.startsWith(t)))
}

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

/** Расстояние в метрах (равнопромежуточная проекция, хватает в пределах города). */
export function meters(a: [number, number], b: [number, number]): number {
  const k = Math.cos((a[0] * Math.PI) / 180)
  const dy = (a[0] - b[0]) * 110540
  const dx = (a[1] - b[1]) * 111320 * k
  return Math.hypot(dx, dy)
}

export function inPolygon(p: [number, number], ring: [number, number][]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i]
    const [yj, xj] = ring[j]
    if (yi > p[0] !== yj > p[0] && p[1] < ((xj - xi) * (p[0] - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** Расстояние в метрах от точки до контура (кольцо [lat, lon]). */
export function distToRing(p: [number, number], ring: [number, number][]): number {
  const k = Math.cos((p[0] * Math.PI) / 180)
  const xy = (q: [number, number]) => [(q[1] - p[1]) * 111320 * k, (q[0] - p[0]) * 110540]
  let best = Infinity
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = xy(ring[j])
    const [bx, by] = xy(ring[i])
    const dx = bx - ax
    const dy = by - ay
    const t = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy))
  }
  return best
}
