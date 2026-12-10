import { ChevronLeft, ChevronRight, CircleHelp, Layers, List, LocateFixed, Maximize2, Minimize2, Plus, Scan, Search, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from '@/components/ui/drawer'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { buildCards, cardState, isDone, latestByRow, phoneAdded, phoneMarks } from '@/lib/derive'
import { CITY_CODES, short, shortList } from '@/lib/kinds'
import { nearestAddress, useMapData } from '@/lib/mapdata'
import { tapGuard } from '@/lib/confirm'
import { useRoute } from '@/lib/route'
import { useStore } from '@/lib/store'
import type { Added, Card, CardState } from '@/lib/types'
import { cn } from '@/lib/utils'
import { distToRing, inPolygon, matches, plural, when } from '@/lib/util'
import { AddDrawer, type AddDraft } from './AddDrawer'
import { AppMenu, RejectedBanner, StatusIcon, SyncButton } from './bits'
import { CardDrawer, type Mate } from './CardDrawer'
import { HelpDrawer } from './HelpDrawer'
import { type MapApi, type MapPoint, MapView } from './MapView'

type Filter = 'all' | 'todo' | 'done' | 'unknown' | 'new'
const SYMBOL: Record<CardState, string> = { todo: '', partial: '', yes: '✓', no: '✕', unknown: '?', mixed: '±' }
const pointKey = (lat: number, lon: number) => `${lat.toFixed(5)},${lon.toFixed(5)}`

export function CityScreen({ code }: { code: string }) {
  const city = Object.keys(CITY_CODES).find((c) => CITY_CODES[c] === code) || ''
  const route = useRoute()
  const data = useMapData(code)
  const objects = useStore((s) => s.objects)
  const marksRaw = useStore((s) => s.marks)
  const addedRaw = useStore((s) => s.added)
  const queue = useStore((s) => s.queue)
  const user = useStore((s) => s.user)
  const parked = useStore((s) => s.parked)

  const cards = useMemo(() => buildCards(objects, city), [objects, city])
  // и неотправленные отметки напарника, который вышел на этом телефоне без сети
  const marks = useMemo(() => phoneMarks(marksRaw, queue, user, parked), [marksRaw, queue, user, parked])
  const latest = useMemo(() => latestByRow(marks), [marks])
  const states = useMemo(() => new Map(cards.map((c) => [c.id, cardState(c, latest)])), [cards, latest])
  const added = useMemo(() => phoneAdded(addedRaw, queue, user, parked).filter((a) => a.city === city), [addedRaw, queue, user, parked, city])
  const lastMark = useMemo(() => {
    const m = new Map<string, { label: string; ts: number; pending: boolean; fixName: string; comment: string }>()
    for (const x of marks) if (!m.get(x.card) || m.get(x.card)!.ts < x.ts) m.set(x.card, { label: x.label, ts: x.ts, pending: Boolean(x.pending), fixName: x.fixName, comment: x.comment })
    return m
  }, [marks])

  // Квартал каждой карточки и здание, в котором она стоит (для серой заливки проверенных домов)
  const where = useMemo(() => {
    const q = new Map<string, number>()
    const b = new Map<string, number>()
    if (!data) return { q, b }
    for (const c of cards) {
      const p: [number, number] = [c.lat, c.lon]
      let qn = data.quarters?.find((x) => inPolygon(p, x.c))?.n
      if (qn == null && data.quarters?.length) qn = [...data.quarters].sort((a, z) => distToRing(p, a.c) - distToRing(p, z.c))[0].n
      if (qn != null) q.set(c.id, qn)
      if (c.byPoint) continue
      let bi = data.buildings.findIndex((x) => inPolygon(p, x.c))
      if (bi < 0) {
        let best = 15
        data.buildings.forEach((x, i) => {
          const d = distToRing(p, x.c)
          if (d < best) {
            best = d
            bi = i
          }
        })
      }
      if (bi >= 0) b.set(c.id, bi)
    }
    return { q, b }
  }, [data, cards])
  // Одна точка на дом: объекты одного здания открываются списком, а не лежат точками друг на друге
  const keyOf = useCallback((c: Card) => (where.b.has(c.id) ? `b:${where.b.get(c.id)}` : pointKey(c.lat, c.lon)), [where])
  const [sel, setSel] = useState<number[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(`obhod-q-${user?.login}-${code}`) || '[]')
    } catch {
      return []
    }
  })
  useEffect(() => localStorage.setItem(`obhod-q-${user?.login}-${code}`, JSON.stringify(sel)), [sel, code, user])
  const inSel = useCallback((c: Card) => sel.length === 0 || sel.includes(where.q.get(c.id) ?? -1), [sel, where])
  const mine = useMemo(() => cards.filter(inSel), [cards, inSel])
  const houseState = useMemo(() => {
    const out = new Map<number, 'todo' | 'done'>()
    for (const c of cards) {
      const bi = where.b.get(c.id)
      if (bi == null) continue
      if (!isDone(states.get(c.id)!)) out.set(bi, 'todo')
      else if (!out.has(bi)) out.set(bi, 'done')
    }
    return out
  }, [cards, states, where])

  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState('')
  const [pointCards, setPointCards] = useState<Card[] | null>(null)
  const [emptyTap, setEmptyTap] = useState<[number, number] | null>(null)
  const [draft, setDraft] = useState<AddDraft | null>(null)
  const [picking, setPicking] = useState<AddDraft | null>(null)
  const [underlay, setUnderlay] = useState(false)
  const [legend, setLegend] = useState(false)
  const [peek, setPeek] = useState<string | null>(null)
  const [houseKey, setHouseKey] = useState<string | null>(null)
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [pickNear, setPickNear] = useState('')
  const [pickWarn, setPickWarn] = useState('')
  const [help, setHelp] = useState(false)
  const [me, setMe] = useState<{ lat: number; lon: number; acc: number } | null>(null)
  const [watching, setWatching] = useState(false)
  const api = useRef<MapApi | null>(null)
  const watchId = useRef<number | null>(null)
  const firstFix = useRef(false)
  const full = route.map || picking !== null

  const drafts = useStore((s) => s.drafts)
  const done = mine.filter((c) => isDone(states.get(c.id)!)).length
  const unknownN = mine.filter((c) => states.get(c.id) === 'unknown').length
  // «Не определить» не считается проверенным и остаётся в «Осталось»: к таким объектам надо вернуться
  const checked = done - unknownN
  const counts = {
    all: mine.length,
    todo: mine.length - checked,
    done: checked,
    unknown: mine.filter((c) => states.get(c.id) === 'unknown').length,
    new: added.length,
  }

  const hay = (c: Card) => `${c.name} ${c.address} ${c.id} ${[...new Set(c.rows.map((r) => `${short(r.kind)} ${r.type}`))].join(' ')}`
  const visible = useMemo(() => {
    return mine.filter((c) => {
      const s = states.get(c.id)!
      if (filter === 'todo' && isDone(s) && s !== 'unknown') return false
      if (filter === 'done' && (!isDone(s) || s === 'unknown')) return false
      if (filter === 'unknown' && s !== 'unknown') return false
      if (filter === 'new') return false
      return matches(hay(c), query)
    })
  }, [mine, states, filter, query])
  // Найдено в других кварталах: подсказка под списком
  const elsewhere = useMemo(() => (query && sel.length ? cards.filter((c) => !inSel(c) && matches(hay(c), query)).length : 0), [cards, query, sel, inSel])
  const otherFilter = useMemo(() => (query && filter !== 'all' ? mine.filter((c) => matches(hay(c), query)).length - visible.length : 0), [mine, query, filter, visible])


  // Один дом: одна группа и один адрес (по карте OSM), даже если в списке он записан по-разному
  const titleOf = useCallback(
    (key: string, cs: Card[]) => (key.startsWith('b:') ? data?.buildings[Number(key.slice(2))]?.a : '') || cs[0]?.address || '',
    [data],
  )
  const groups = useMemo(() => {
    const by = new Map<string, Card[]>()
    for (const c of visible) {
      const k = keyOf(c)
      by.set(k, [...(by.get(k) || []), c])
    }
    return [...by].map(([key, cs]) => ({ key, address: titleOf(key, cs), cards: cs }))
  }, [visible, keyOf, titleOf])
  // Добавленные на месте объекты по домам: показываем их в списке дома
  const addedIn = useMemo(() => {
    const m = new Map<string, Added[]>()
    if (!data) return m
    for (const a of added) {
      const bi = data.buildings.findIndex((b) => inPolygon([a.lat, a.lon], b.c))
      if (bi < 0) continue
      m.set(`b:${bi}`, [...(m.get(`b:${bi}`) || []), a])
    }
    return m
  }, [added, data])

  const visibleAdded = useMemo(() => {
    if (filter !== 'all' && filter !== 'new') return []
    const inGroups = new Set(groups.flatMap((g) => (addedIn.get(g.key) || []).map((a) => a.id)))
    return added.filter((a) => !inGroups.has(a.id) && matches(`${a.name} ${a.address} ${shortList(a.kind)}`, query))
  }, [added, filter, query, groups, addedIn])

  const points = useMemo<MapPoint[]>(() => {
    const byKey = new Map<string, { lat: number; lon: number; cards: Card[] }>()
    for (const c of cards) {
      const k = keyOf(c)
      const b = where.b.has(c.id) ? data?.buildings[where.b.get(c.id)!] : undefined
      const at = b?.p ?? [c.lat, c.lon]
      const p = byKey.get(k) || { lat: at[0], lon: at[1], cards: [] }
      p.cards.push(c)
      byKey.set(k, p)
    }
    const out: MapPoint[] = []
    for (const [key, p] of byKey) {
      const dim = !p.cards.some(inSel)
      const sub = key.startsWith('b:') ? data?.buildings[Number(key.slice(2))]?.n : undefined
      if (p.cards.length === 1) {
        const s = states.get(p.cards[0].id)!
        out.push({ key, lat: p.lat, lon: p.lon, state: s, label: SYMBOL[s], dim, sub })
      } else {
        const n = p.cards.filter((c) => isDone(states.get(c.id)!)).length
        out.push({ key, lat: p.lat, lon: p.lon, state: n === 0 ? 'todo' : n === p.cards.length ? 'yes' : 'housepart', label: String(p.cards.length), dim, sub })
      }
    }
    for (const a of added) out.push({ key: `n:${a.id}`, lat: a.lat, lon: a.lon, state: 'new', label: '+' })
    return out
  }, [cards, states, added, inSel, keyOf, where, data])

  const go = useRoute((s) => s.go)
  // С полноэкранной карты карточка открывается поверх неё, без мелькания списка
  const openCard = useCallback((id: string) => go({ city: code, card: id, map: useRoute.getState().map }), [go, code])
  const taken = useMemo(() => new Set([...where.b.values()]), [where])
  const card = cards.find((c) => c.id === route.card) || null
  const mates = useMemo<Mate[]>(() => {
    if (!card) return []
    const k = keyOf(card)
    return cards
      .filter((c) => c.id !== card.id && (keyOf(c) === k || c.address === card.address))
      .map((c) => ({ id: c.id, name: c.name, byKind: Object.fromEntries(c.slots.map((sl) => [sl.kind, latest.get(sl.id)?.status])) }))
  }, [card, cards, latest, keyOf])
  // Номер и стрелки в карточке считаются внутри выбранных кварталов
  const nav = card && sel.length && inSel(card) ? mine : cards
  const pointAdded = openKey ? addedIn.get(openKey) || [] : []
  const index = card ? nav.indexOf(card) : -1

  const onPoint = useCallback(
    (key: string) => {
      setEmptyTap(null)
      setSelected(key)
      if (key.startsWith('n:')) {
        const a = added.find((x) => `n:${x.id}` === key)
        if (a) openAdded(a)
        return
      }
      setPeek(null)
      const here = cards.filter((c) => keyOf(c) === key)
      if (here.length === 1 && !addedIn.has(key)) openCard(here[0].id)
      else {
        setOpenKey(key)
        setPointCards(here)
      }
    },
    [added, cards, openCard, keyOf, addedIn],
  )

  const onEmpty = useCallback(
    (lat: number, lon: number) => {
      if (picking || Date.now() < tapGuard.until) return
      setSelected('')
      if (peek) {
        setPeek(null)
        return
      }
      setEmptyTap((prev) => (prev ? null : [lat, lon]))
    },
    [picking, peek],
  )

  // «На карте»: карта на весь экран, внизу полоска с названием, из неё карточка открывается снова
  const showOnMap = (c: Card) => {
    route.go({ city: code, map: true }, { replace: true })
    const key = keyOf(c)
    setSelected(key)
    setPeek(c.id)
    setTimeout(() => api.current?.focus(c.lat, c.lon, 18), 250)
  }
  const fitSel = useCallback(() => {
    const qs = data?.quarters?.filter((q) => sel.includes(q.n)) ?? []
    if (qs.length) api.current?.fitTo(qs.flatMap((q) => q.c))
    else api.current?.fit()
  }, [data, sel])
  const firstFit = useRef(true)
  useEffect(() => {
    if (firstFit.current) {
      firstFit.current = false
      if (!sel.length) return
    }
    const t = setTimeout(fitSel, 50)
    return () => clearTimeout(t)
  }, [sel, fitSel])
  const peekCard = peek ? cards.find((c) => c.id === peek) : null
  const lastCard = useRef('')
  useEffect(() => {
    if (route.card) {
      lastCard.current = route.card
      return
    }
    if (!lastCard.current) return
    const id = lastCard.current
    const t = setTimeout(() => document.querySelector(`[data-card="${id}"]`)?.scrollIntoView({ block: 'center' }), 50)
    return () => clearTimeout(t)
  }, [route.card])

  const step = (dir: -1 | 1, opts?: { onlyTodo?: boolean }) => {
    if (opts?.onlyTodo) {
      const todo = (c: Card) => !isDone(states.get(c.id)!) && c.id !== card?.id && inSel(c)
      // сначала непроверенные в этом же доме, потом дальше по списку
      // при поиске или фильтре идём по тому, что видно в списке
      const order = query || filter !== 'all' ? visible : cards
      const all = order.indexOf(card!)
      const next =
        (card && order.find((c) => todo(c) && keyOf(c) === keyOf(card))) || (all >= 0 ? order.slice(all + 1).find(todo) : undefined) || order.find(todo)
      if (!next) {
        toast.success(
          query ? 'По поиску всё отмечено. Очистите поиск, чтобы идти дальше' : filter !== 'all' ? 'В этом фильтре всё отмечено' : sel.length ? 'Все объекты выбранных кварталов проверены' : 'Все объекты участка проверены',
        )
        route.back({ city: code })
        return
      }
      route.go({ city: code, card: next.id, map: route.map }, { replace: true })
      setSelected(keyOf(next))
      api.current?.focus(next.lat, next.lon)
      return
    }
    const next = nav[index + dir]
    if (next) {
      route.go({ city: code, card: next.id, map: route.map }, { replace: true })
      setSelected(keyOf(next))
      api.current?.focus(next.lat, next.lon)
    }
  }

  const toggleWatch = () => {
    if (watching) {
      if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current)
      watchId.current = null
      setWatching(false)
      setMe(null)
      return
    }
    if (!('geolocation' in navigator)) {
      toast.error('Телефон не отдаёт местоположение')
      return
    }
    firstFix.current = false
    setWatching(true)
    setTimeout(() => {
      if (!firstFix.current && watchId.current != null) toast('Место пока не определилось. Выйдите на открытое место или проверьте, включена ли геолокация', { id: 'geo' })
    }, 15000)
    watchId.current = navigator.geolocation.watchPosition(
      (p) => {
        setMe({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy })
        if (!firstFix.current) {
          firstFix.current = true
          api.current?.focus(p.coords.latitude, p.coords.longitude, 17.5)
        }
      },
      () => {
        toast.error('Нет доступа к местоположению. Разрешите его в настройках браузера')
        setWatching(false)
      },
      { enableHighAccuracy: true, maximumAge: 10000 },
    )
  }
  useEffect(() => () => {
    if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current)
  }, [])

  const pointInfo = (lat: number, lon: number) => {
    const near = data ? nearestAddress(data, lat, lon) : ''
    const q = data?.quarters?.find((x) => inPolygon([lat, lon], x.c))?.n
    const warn = sel.length && (q == null || !sel.includes(q)) ? 'Точка вне ваших кварталов: проверьте её на карте' : ''
    return { near, warn }
  }
  const withPoint = (d: AddDraft, lat: number, lon: number): AddDraft => {
    const { near, warn } = pointInfo(lat, lon)
    return { ...d, lat, lon, near, warn, address: d.address || near }
  }
  const startAdd = (lat?: number, lon?: number) => {
    setEmptyTap(null)
    setDraft(lat != null && lon != null ? withPoint({}, lat, lon) : {})
  }
  const openAdded = (a: Added) => {
    setDraft({ edit: a, ...pointInfo(a.lat, a.lon) })
    api.current?.focus(a.lat, a.lon)
  }

  const locateFor = (d: AddDraft) => {
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const lat = p.coords.latitude
        const lon = p.coords.longitude
        setDraft(withPoint(d, lat, lon))
        if (p.coords.accuracy > 40) toast(`Точность ${Math.round(p.coords.accuracy)} м: проверьте точку на карте`)
      },
      () => toast.error('Нет доступа к местоположению'),
      { enableHighAccuracy: true, timeout: 15000 },
    )
  }

  const confirmPick = () => {
    if (!picking || !api.current) return
    const [lat, lon] = api.current.getCenter()
    setDraft(withPoint(picking, lat, lon))
    setPicking(null)
  }

  const chip = (f: Filter, label: string) => (
    <button
      key={f}
      onClick={() => setFilter(f)}
      className={cn('h-9 shrink-0 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors', filter === f ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300 bg-white active:bg-neutral-100')}
    >
      {label} <span className={filter === f ? 'text-neutral-300' : 'text-muted-foreground'}>{counts[f]}</span>
    </button>
  )

  if (!city) return null

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <header className="z-10 flex h-14 shrink-0 items-center gap-1 border-b bg-background pr-1 pl-1">
        <Button variant="ghost" size="icon" className="size-10" onClick={() => route.go({}, { replace: true })} aria-label="К выбору города">
          <ChevronLeft className="size-5" />
        </Button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-base leading-tight font-semibold">{city}</div>
          <div className="truncate text-xs text-muted-foreground">
            {sel.length ? `Кв. ${[...sel].sort((a, b) => a - b).join(', ')}: проверено ${checked} из ${mine.length}` : `Проверено ${checked} из ${cards.length}`}
          </div>
        </div>
        <SyncButton />
        <AppMenu onHelp={() => setHelp(true)} />
      </header>
      <Progress value={mine.length ? (100 * done) / mine.length : 0} className="h-1 shrink-0 rounded-none" />
      <RejectedBanner />

      <div className={cn('relative isolate shrink-0 border-b bg-neutral-100', full ? 'min-h-0 flex-1' : 'h-[32dvh]')}>
        {data && (
          <MapView
            data={data}
            points={points}
            selected={selected}
            draft={emptyTap}
            me={me}
            underlay={underlay}
            houseState={houseState}
            taken={taken}
            picking={picking !== null}
            onMoveEnd={(lat, lon) => {
              if (!picking || !data) return
              const { near, warn } = pointInfo(lat, lon)
              setPickNear(near)
              setPickWarn(warn)
            }}
            quarters={sel}
            onPoint={onPoint}
            onEmpty={onEmpty}
            onReady={(a) => {
              api.current = a
              if (sel.length) setTimeout(fitSel, 0)
            }}
          />
        )}
        {picking && (
          <div className="pointer-events-none absolute inset-0 z-[500] flex items-center justify-center">
            <div className="relative size-10">
              <div className="absolute top-0 left-1/2 h-full w-0.5 -translate-x-1/2 bg-neutral-900" />
              <div className="absolute top-1/2 left-0 h-0.5 w-full -translate-y-1/2 bg-neutral-900" />
            </div>
          </div>
        )}
        {picking && (
          <div className="absolute top-2 right-2 z-[500] flex flex-col gap-2">
            <MapButton label="Где я" onClick={toggleWatch} active={watching}>
              <LocateFixed />
            </MapButton>
            <MapButton label={sel.length ? 'Мои кварталы целиком' : 'Весь участок'} onClick={fitSel}>
              <Scan />
            </MapButton>
          </div>
        )}
        {!picking && (
          <div className="absolute top-2 right-2 z-[500] flex flex-col gap-2">
            <MapButton
              label={full ? 'Свернуть карту' : 'Карта на весь экран'}
              onClick={() => {
                if (full) route.back({ city: code })
                else {
                  route.go({ city: code, map: true })
                  if (sel.length) setTimeout(fitSel, 350)
                }
              }}
            >
              {full ? <Minimize2 /> : <Maximize2 />}
            </MapButton>
            <MapButton label="Где я" onClick={toggleWatch} active={watching}>
              <LocateFixed />
            </MapButton>
            <MapButton label={sel.length ? 'Мои кварталы целиком' : 'Весь участок'} onClick={fitSel}>
              <Scan />
            </MapButton>
            <MapButton label="Подложка OpenStreetMap" onClick={() => setUnderlay((v) => !v)} active={underlay}>
              <Layers />
            </MapButton>
            <MapButton label="Что значат знаки" onClick={() => setLegend((v) => !v)} active={legend}>
              <CircleHelp />
            </MapButton>
          </div>
        )}

        {peekCard && !picking && !emptyTap && !card && (
          <div className="absolute inset-x-2 bottom-2 z-[500] flex items-center gap-2 rounded-xl border bg-background p-2 shadow-lg">
            <div className="min-w-0 flex-1 pl-1">
              <div className="truncate text-sm font-medium">{peekCard.name}</div>
              <div className="truncate text-xs text-muted-foreground">{peekCard.address}</div>
            </div>
            <Button
              className="h-10"
              onClick={() => {
                setPeek(null)
                openCard(peekCard.id)
              }}
            >
              Открыть
            </Button>
            <Button variant="ghost" size="icon" className="size-10" onClick={() => setPeek(null)} aria-label="Скрыть">
              <X />
            </Button>
          </div>
        )}
        {emptyTap && !picking && (
          <div className="absolute inset-x-2 bottom-2 z-[500] flex items-center gap-2 rounded-xl border bg-background p-2 shadow-lg">
            <span className="flex-1 pl-1 text-sm">Добавить объект в этой точке?</span>
            <Button variant="ghost" className="h-10" onClick={() => setEmptyTap(null)}>
              Нет
            </Button>
            <Button className="h-10" onClick={() => startAdd(emptyTap[0], emptyTap[1])}>
              <Plus /> Добавить
            </Button>
          </div>
        )}
        {picking && (
          <div className="absolute inset-x-2 bottom-2 z-[500] rounded-xl border bg-background p-2 shadow-lg">
            <p className="px-1 text-sm">Сдвиньте карту, чтобы перекрестие встало на объект</p>
            <p className="px-1 text-sm font-medium">{pickNear ? `Перекрестие у дома ${pickNear}` : 'Под перекрестием нет дома с адресом'}</p>
            <p className="px-1 pb-2 text-sm">{pickWarn}</p>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="outline"
                className="h-11"
                onClick={() => {
                  setDraft(picking)
                  setPicking(null)
                }}
              >
                Отмена
              </Button>
              <Button className="h-11" onClick={confirmPick}>
                Здесь
              </Button>
            </div>
          </div>
        )}
        {full && !picking && !emptyTap && !peekCard && (
          <Button variant="outline" className="absolute bottom-3 left-3 z-[500] h-11 bg-background shadow-md" onClick={() => route.back({ city: code })}>
            <List /> Список
          </Button>
        )}
      </div>

      {!full && (
        <>
          <div className="shrink-0 space-y-2 border-b px-3 pt-2 pb-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Название, улица или номер" className="h-11 pr-10 pl-9 text-base" enterKeyHint="search" />
              {query && (
                <button className="absolute top-1/2 right-1 flex size-9 -translate-y-1/2 items-center justify-center" onClick={() => setQuery('')} aria-label="Очистить">
                  <X className="size-4" />
                </button>
              )}
            </div>
            <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-0.5 [mask-image:linear-gradient(to_right,black_88%,transparent)] [scrollbar-width:none]">
              {chip('all', 'Все')}
              {chip('todo', 'Осталось')}
              {chip('done', 'Проверено')}
              {chip('unknown', 'Не определить')}
              {chip('new', 'Добавлены')}
            </div>
            {(data?.quarters?.length ?? 0) > 1 && (
              <div className="-mx-3 flex items-center gap-2 overflow-x-auto px-3 pb-0.5 [mask-image:linear-gradient(to_right,black_88%,transparent)] [scrollbar-width:none]">
                <span className="shrink-0 text-xs text-muted-foreground">Мои кварталы</span>
                {data!.quarters.map((q) => {
                  const on = sel.includes(q.n)
                  const n = cards.filter((c) => where.q.get(c.id) === q.n).length
                  return (
                    <button
                      key={q.n}
                      aria-pressed={on}
                      onClick={() => setSel((p) => (on ? p.filter((x) => x !== q.n) : [...p, q.n]))}
                      className={cn('h-9 shrink-0 rounded-md border px-3 text-sm font-medium whitespace-nowrap', on ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300 bg-white active:bg-neutral-100')}
                    >
                      кв. {q.n} <span className={on ? 'text-neutral-300' : 'text-muted-foreground'}>{n}</span>
                    </button>
                  )
                })}
                {sel.length > 0 && (
                  <button onClick={() => setSel([])} className="h-9 shrink-0 px-2 text-sm text-muted-foreground underline">
                    все
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-24">
            {groups.map((g) => (
              <section key={g.key}>
                <button
                  className="sticky top-0 z-[1] flex w-full items-center gap-2 border-b bg-neutral-50/95 px-4 py-2 text-left text-[13px] font-semibold text-neutral-700 backdrop-blur"
                  onClick={() => {
                    const c = g.cards[0]
                    setSelected(g.key)
                    api.current?.focus(c.lat, c.lon)
                    setOpenKey(g.key)
                    setPointCards(cards.filter((x) => keyOf(x) === g.key))
                  }}
                >
                  <span className="flex-1 truncate">{g.address || 'Без адреса'}</span>
                  {g.cards.some((c) => c.byPoint) && <span className="rounded border border-neutral-300 px-1.5 text-[11px] font-normal">по точке</span>}
                  {g.cards.length > 1 && (
                    <span className="text-[12px] font-normal text-muted-foreground">
                      {g.cards.filter((c) => isDone(states.get(c.id)!)).length}/{g.cards.length}
                    </span>
                  )}
                </button>
                {g.cards.map((c) => {
                  const s = states.get(c.id)!
                  const lm = lastMark.get(c.id)
                  return (
                    <button
                      key={c.id}
                      data-card={c.id}
                      onClick={() => {
                        setSelected(keyOf(c))
                        api.current?.focus(c.lat, c.lon)
                        openCard(c.id)
                      }}
                      className={cn('flex w-full items-center gap-3 border-b px-4 py-3 text-left active:bg-neutral-100', isDone(s) && 'bg-neutral-50')}>
                      <StatusIcon state={s} />
                      <div className="min-w-0 flex-1">
                        <div className={cn('truncate text-[15px] font-medium', isDone(s) && 'text-neutral-500')}>{lm?.fixName || c.name}</div>
                        <div className="truncate text-xs text-muted-foreground">{[...new Set(c.rows.map((r) => short(r.kind)))].join(' · ')}</div>
                        {drafts[c.id] && <div className="text-xs font-medium text-neutral-900">Черновик: ответы не сохранены</div>}
                        {s === 'unknown' && lm?.comment && <div className="truncate text-xs text-neutral-700">{lm.comment}</div>}
                        {lm?.pending && <div className="text-xs text-neutral-600">Ждёт отправки</div>}
                      </div>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                    </button>
                  )
                })}
                {(filter === 'all' || filter === 'new') &&
                  (addedIn.get(g.key) || []).filter((a) => matches(`${a.name} ${a.address} ${shortList(a.kind)}`, query)).map((a) => <AddedRow key={a.id} a={a} onClick={() => openAdded(a)} />)}
              </section>
            ))}
            {visibleAdded.length > 0 && (
              <section>
                <div className="sticky top-0 z-[1] border-b bg-neutral-50/95 px-4 py-2 text-[13px] font-semibold text-neutral-700">Добавлены на месте</div>
                {visibleAdded.map((a) => (
                  <AddedRow key={a.id} a={a} onClick={() => openAdded(a)} />
                ))}
              </section>
            )}
            {otherFilter > 0 && (
              <button className="w-full px-4 py-4 text-center text-sm underline" onClick={() => setFilter('all')}>
                В других фильтрах найдено: {otherFilter}. Показать все
              </button>
            )}
            {elsewhere > 0 && (
              <button className="w-full px-4 py-4 text-center text-sm underline" onClick={() => setSel([])}>
                В других кварталах найдено: {elsewhere}. Показать все кварталы
              </button>
            )}
            {groups.length === 0 && visibleAdded.length === 0 && <p className="px-4 py-8 text-center text-sm text-muted-foreground">{objects.length ? 'Ничего не найдено' : 'Список загружается…'}</p>}
          </div>
        </>
      )}

      {!picking && !card && !draft && !pointCards && !emptyTap && (
        <Button className="fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 size-14 rounded-full shadow-lg" onClick={() => startAdd()} aria-label="Добавить объект">
          <Plus className="size-6" />
        </Button>
      )}

      <CardDrawer
        card={card}
        quarter={card && (data?.quarters?.length ?? 0) > 1 ? where.q.get(card.id) : undefined}
        mates={mates}
        house={card ? titleOf(keyOf(card), [card]) : ''}
        index={index}
        total={nav.length}
        marks={marks}
        position={me}
        onClose={() => {
          route.back({ city: code, map: route.map })
          // открыли из списка дома: возвращаемся в этот список
          if (houseKey) setPointCards(cards.filter((c) => keyOf(c) === houseKey))
        }}
        onStep={step}
        onShowOnMap={showOnMap}
      />
      <Drawer open={legend} onOpenChange={setLegend}>
        <DrawerContent className="max-h-[85dvh]">
          <DrawerHeader className="text-left">
            <DrawerTitle>Что значат знаки на карте</DrawerTitle>
          </DrawerHeader>
          <div className="overflow-y-auto px-4 pb-6">
            <Legend onClose={() => setLegend(false)} />
          </div>
        </DrawerContent>
      </Drawer>
      <Drawer
        open={!!pointCards}
        onOpenChange={(v) => {
          if (v) return
          setPointCards(null)
          setHouseKey(null)
        }}
      >
        <DrawerContent className="max-h-[80dvh]">
          <DrawerHeader className="text-left">
            <DrawerTitle>{openKey && pointCards ? titleOf(openKey, pointCards) : ''}</DrawerTitle>
            <p className="text-sm text-muted-foreground">
              В списке {pointCards?.length ?? 0} {plural(pointCards?.length ?? 0, 'объект', 'объекта', 'объектов')}
              {openKey && addedIn.get(openKey)?.length ? `, добавлено на месте: ${addedIn.get(openKey)!.length}` : ''}
            </p>
          </DrawerHeader>
          <div className="overflow-y-auto pb-6">
            {pointCards?.map((c) => (
              <button
                key={c.id}
                className="flex w-full items-center gap-3 border-t px-4 py-3 text-left active:bg-neutral-100"
                onClick={() => {
                  setHouseKey(keyOf(c))
                  setPointCards(null)
                  openCard(c.id)
                }}
              >
                <StatusIcon state={states.get(c.id)!} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-medium">{c.name}</div>
                  <div className="truncate text-xs text-muted-foreground">{[...new Set(c.rows.map((r) => short(r.kind)))].join(' · ')}</div>
                </div>
                <ChevronRight className="size-4 text-muted-foreground" />
              </button>
            ))}
            {pointAdded.map((a) => (
              <AddedRow
                key={a.id}
                a={a}
                onClick={() => {
                  setPointCards(null)
                  openAdded(a)
                }}
              />
            ))}
            {openKey?.startsWith('b:') && data && (
              <div className="px-4 py-3">
                <Button
                  variant="outline"
                  className="h-11 w-full"
                  onClick={() => {
                    const b = data.buildings[Number(openKey.slice(2))]
                    setPointCards(null)
                    if (b.p) startAdd(b.p[0], b.p[1])
                  }}
                >
                  <Plus /> Добавить объект в этом доме
                </Button>
              </div>
            )}
          </div>
        </DrawerContent>
      </Drawer>
      <AddDrawer
        draft={draft}
        city={city}
        objects={objects}
        onClose={() => setDraft(null)}
        onPick={(d) => {
          setDraft(null)
          setPicking(d)
          setPickNear(d.near || '')
          setPickWarn(d.warn || '')
          if (d.lat != null && d.lon != null) setTimeout(() => api.current?.focus(d.lat!, d.lon!, 17.25), 300)
        }}
        onLocate={locateFor}
      />
      <HelpDrawer open={help} onOpenChange={setHelp} />
    </div>
  )
}

function MapButton({ children, label, onClick, active }: { children: React.ReactNode; label: string; onClick: () => void; active?: boolean }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        'flex size-10 items-center justify-center rounded-lg border shadow-sm [&_svg]:size-5',
        active ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300 bg-white text-neutral-900 active:bg-neutral-100',
      )}
    >
      {children}
    </button>
  )
}

function AddedRow({ a, onClick }: { a: Added; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-3 border-b px-4 py-3 text-left active:bg-neutral-100">
      <StatusIcon state="new" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] font-medium">{a.name}</div>
        <div className="truncate text-xs text-muted-foreground">
          {shortList(a.kind)}
          {a.address ? ` · ${a.address}` : ''}
        </div>
        <div className="truncate text-xs text-neutral-600">
          {a.label}, {when(a.ts)}
          {a.pending ? ', ждёт отправки' : ''}
        </div>
      </div>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )
}

function Legend({ onClose }: { onClose: () => void }) {
  const row = (icon: React.ReactNode, text: string) => (
    <div className="flex items-center gap-2.5">
      <span className="flex w-8 shrink-0 justify-center">{icon}</span>
      <span>{text}</span>
    </div>
  )
  const dot = (cls: string, label = '') => <span className={cn('pt', cls)} style={{ width: 24, height: 24, fontSize: 11 }}>{label}</span>
  return (
    <div className="space-y-2 text-[15px]">
      {row(dot('pt-todo'), 'ещё не проверен')}
      {row(dot('pt-partial'), 'ответили не на все строки')}
      {row(dot('pt-yes', '✓'), 'проверен, объект на месте')}
      {row(dot('pt-no', '✕'), 'проверен, объекта нет')}
      {row(dot('pt-unknown', '?'), 'есть «не определить»: вернуться позже')}
      {row(dot('pt-todo', '3'), 'дом, где несколько объектов')}
      {row(dot('pt-housepart', '3'), 'в доме проверено не всё')}
      {row(dot('pt-new', '+'), 'добавлен на месте')}
      {row(<span className="block h-4 w-6 border border-neutral-900 bg-white" />, 'в доме есть что проверить')}
      {row(<span className="block h-4 w-6 border border-neutral-500 bg-[#b5b5b5]" />, 'в доме всё проверено')}
      {row(<span className="block w-7 border-t-2 border-dashed border-neutral-700" />, 'граница квартала')}
      {row(<span className="block w-7 border-t-[3px] border-neutral-900" />, 'ваши кварталы')}
      {row(<span className="block size-3 rounded-full border-2 border-neutral-900 opacity-50" />, 'объект не из ваших кварталов')}
      <Button variant="outline" className="mt-3 h-11 w-full" onClick={onClose}>
        Понятно
      </Button>
    </div>
  )
}
