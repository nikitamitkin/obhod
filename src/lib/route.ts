import { create } from 'zustand'

/** Маршрут в адресе страницы: #/ARH, #/ARH/ARH-017, #/ARH/map. Кнопка «Назад» на телефоне закрывает карточку. */
export interface Route {
  city: string
  card: string
  map: boolean
}

function parse(hash: string): Route {
  const [city = '', second = ''] = hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent)
  return { city, card: second && second !== 'map' ? second : '', map: second === 'map' }
}

function build(r: Partial<Route>): string {
  if (!r.city) return '#/'
  if (r.card) return `#/${r.city}/${encodeURIComponent(r.card)}`
  if (r.map) return `#/${r.city}/map`
  return `#/${r.city}`
}

interface RouteState extends Route {
  go: (r: Partial<Route>, opts?: { replace?: boolean }) => void
  back: (fallback: Partial<Route>) => void
}

export const useRoute = create<RouteState>()((set) => ({
  ...parse(location.hash),
  go(r, opts) {
    const hash = build(r)
    if (opts?.replace) history.replaceState(history.state, '', hash)
    else history.pushState({ depth: (history.state?.depth || 0) + 1 }, '', hash)
    set(parse(hash))
  },
  back(fallback) {
    if (history.state?.depth > 0) history.back()
    else {
      const hash = build(fallback)
      history.replaceState(null, '', hash)
      set(parse(hash))
    }
  },
}))

window.addEventListener('popstate', () => useRoute.setState(parse(location.hash)))
