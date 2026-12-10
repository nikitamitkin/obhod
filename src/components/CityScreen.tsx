import { ChevronLeft, ChevronRight, Layers, List, LocateFixed, Maximize2, Minimize2, Plus, Scan, Search, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from '@/components/ui/drawer'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { buildCards, cardState, effectiveAdded, effectiveMarks, isDone, latestByRow } from '@/lib/derive'
import { CITY_CODES, short } from '@/lib/kinds'
import { nearestAddress, useMapData } from '@/lib/mapdata'
import { useRoute } from '@/lib/route'
import { useStore } from '@/lib/store'
import type { Added, Card, CardState } from '@/lib/types'
import { cn } from '@/lib/utils'
import { norm, when } from '@/lib/util'
import { AddDrawer, type AddDraft } from './AddDrawer'
import { AppMenu, StatusIcon, SyncButton } from './bits'
import { CardDrawer } from './CardDrawer'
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

  const cards = useMemo(() => buildCards(objects, city), [objects, city])
  const marks = useMemo(() => effectiveMarks(marksRaw, queue, user), [marksRaw, queue, user])
  const latest = useMemo(() => latestByRow(marks), [marks])
  const states = useMemo(() => new Map(cards.map((c) => [c.id, cardState(c, latest)])), [cards, latest])
  const added = useMemo(() => effectiveAdded(addedRaw, queue, user).filter((a) => a.city === city), [addedRaw, queue, user, city])
  const lastMark = useMemo(() => {
    const m = new Map<string, { label: string; ts: number }>()
    for (const x of marks) if (!m.get(x.card) || m.get(x.card)!.ts < x.ts) m.set(x.card, { label: x.label, ts: x.ts })
    return m
  }, [marks])

  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState('')
  const [pointCards, setPointCards] = useState<Card[] | null>(null)
  const [emptyTap, setEmptyTap] = useState<[number, number] | null>(null)
  const [draft, setDraft] = useState<AddDraft | null>(null)
  const [picking, setPicking] = useState<AddDraft | null>(null)
  const [underlay, setUnderlay] = useState(false)
  const [help, setHelp] = useState(false)
  const [me, setMe] = useState<{ lat: number; lon: number; acc: number } | null>(null)
  const [watching, setWatching] = useState(false)
  const api = useRef<MapApi | null>(null)
  const watchId = useRef<number | null>(null)
  const firstFix = useRef(false)
  const full = route.map || picking !== null

  const done = cards.filter((c) => isDone(states.get(c.id)!)).length
  const counts = {
    all: cards.length,
    todo: cards.length - done,
    done,
    unknown: cards.filter((c) => states.get(c.id) === 'unknown').length,
    new: added.length,
  }

  const visible = useMemo(() => {
    const q = norm(query)
    return cards.filter((c) => {
      const s = states.get(c.id)!
      if (filter === 'todo' && isDone(s)) return false
      if (filter === 'done' && !isDone(s)) return false
      if (filter === 'unknown' && s !== 'unknown') return false
      if (filter === 'new') return false
      if (!q) return true
      return norm(`${c.name} ${c.address} ${c.id} ${c.rows.map((r) => `${short(r.kind)} ${r.type}`).join(' ')}`).includes(q)
    })
  }, [cards, states, filter, query])

  const visibleAdded = useMemo(() => {
    if (filter !== 'all' && filter !== 'new') return []
    const q = norm(query)
    return added.filter((a) => !q || norm(`${a.name} ${a.address} ${short(a.kind)}`).includes(q))
  }, [added, filter, query])

  const groups = useMemo(() => {
    const out: { address: string; cards: Card[] }[] = []
    for (const c of visible) {
      if (out.length && out[out.length - 1].address === c.address) out[out.length - 1].cards.push(c)
      else out.push({ address: c.address, cards: [c] })
    }
    return out
  }, [visible])

  const points = useMemo<MapPoint[]>(() => {
    const byKey = new Map<string, { lat: number; lon: number; cards: Card[] }>()
    for (const c of cards) {
      const k = pointKey(c.lat, c.lon)
      const p = byKey.get(k) || { lat: c.lat, lon: c.lon, cards: [] }
      p.cards.push(c)
      byKey.set(k, p)
    }
    const out: MapPoint[] = []
    for (const [key, p] of byKey) {
      if (p.cards.length === 1) {
        const s = states.get(p.cards[0].id)!
        out.push({ key, lat: p.lat, lon: p.lon, state: s, label: SYMBOL[s] })
      } else {
        const n = p.cards.filter((c) => isDone(states.get(c.id)!)).length
        out.push({ key, lat: p.lat, lon: p.lon, state: n === 0 ? 'todo' : n === p.cards.length ? 'yes' : 'partial', label: String(p.cards.length) })
      }
    }
    for (const a of added) out.push({ key: `n:${a.id}`, lat: a.lat, lon: a.lon, state: 'new', label: '+' })
    return out
  }, [cards, states, added])

  const openCard = useCard(code)
  const card = cards.find((c) => c.id === route.card) || null
  const index = card ? cards.indexOf(card) : -1

  const onPoint = useCallback(
    (key: string) => {
      setEmptyTap(null)
      setSelected(key)
      if (key.startsWith('n:')) {
        const a = added.find((x) => `n:${x.id}` === key)
        if (a) setDraft({ edit: a })
        return
      }
      const here = cards.filter((c) => pointKey(c.lat, c.lon) === key)
      if (here.length === 1) openCard(here[0].id)
      else setPointCards(here)
    },
    [added, cards, openCard],
  )

  const onEmpty = useCallback(
    (lat: number, lon: number) => {
      if (picking) return
      setSelected('')
      setEmptyTap((prev) => (prev ? null : [lat, lon]))
    },
    [picking],
  )

  const showOnMap = (c: Card) => {
    route.back({ city: code })
    const key = pointKey(c.lat, c.lon)
    setSelected(key)
    setTimeout(() => api.current?.focus(c.lat, c.lon, 18), 250)
  }

  const step = (dir: -1 | 1, opts?: { onlyTodo?: boolean }) => {
    if (opts?.onlyTodo) {
      const next = cards.slice(index + 1).find((c) => !isDone(states.get(c.id)!) && c.id !== card?.id) || cards.find((c) => !isDone(states.get(c.id)!) && c.id !== card?.id)
      if (!next) {
        toast.success('Все объекты участка проверены')
        route.back({ city: code })
        return
      }
      route.go({ city: code, card: next.id }, { replace: true })
      setSelected(pointKey(next.lat, next.lon))
      return
    }
    const next = cards[index + dir]
    if (next) {
      route.go({ city: code, card: next.id }, { replace: true })
      setSelected(pointKey(next.lat, next.lon))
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

  const startAdd = (lat?: number, lon?: number) => {
    setEmptyTap(null)
    setDraft({ lat, lon, address: lat != null && lon != null && data ? nearestAddress(data, lat, lon) : '' })
  }

  const locateFor = (d: AddDraft) => {
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const lat = p.coords.latitude
        const lon = p.coords.longitude
        setDraft({ ...d, lat, lon, address: data ? nearestAddress(data, lat, lon) || d.address : d.address })
        if (p.coords.accuracy > 40) toast(`Точность ${Math.round(p.coords.accuracy)} м: проверьте точку на карте`)
      },
      () => toast.error('Нет доступа к местоположению'),
      { enableHighAccuracy: true, timeout: 15000 },
    )
  }

  const confirmPick = () => {
    if (!picking || !api.current) return
    const [lat, lon] = api.current.getCenter()
    setDraft({ ...picking, lat, lon, address: data ? nearestAddress(data, lat, lon) || picking.address : picking.address })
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
          <div className="text-xs text-muted-foreground">
            Проверено {done} из {cards.length}
          </div>
        </div>
        <SyncButton />
        <AppMenu onHelp={() => setHelp(true)} />
      </header>
      <Progress value={cards.length ? (100 * done) / cards.length : 0} className="h-1 shrink-0 rounded-none" />

      <div className={cn('relative isolate shrink-0 border-b bg-neutral-100', full ? 'min-h-0 flex-1' : 'h-[38dvh]')}>
        {data && (
          <MapView
            data={data}
            points={points}
            selected={selected}
            draft={emptyTap}
            me={me}
            underlay={underlay}
            onPoint={onPoint}
            onEmpty={onEmpty}
            onReady={(a) => {
              api.current = a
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
        {!picking && (
          <div className="absolute top-2 right-2 z-[500] flex flex-col gap-2">
            <MapButton label={full ? 'Свернуть карту' : 'Карта на весь экран'} onClick={() => (full ? route.back({ city: code }) : route.go({ city: code, map: true }))}>
              {full ? <Minimize2 /> : <Maximize2 />}
            </MapButton>
            <MapButton label="Где я" onClick={toggleWatch} active={watching}>
              <LocateFixed />
            </MapButton>
            <MapButton label="Весь участок" onClick={() => api.current?.fit()}>
              <Scan />
            </MapButton>
            <MapButton label="Подложка OpenStreetMap" onClick={() => setUnderlay((v) => !v)} active={underlay}>
              <Layers />
            </MapButton>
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
            <p className="px-1 pb-2 text-sm">Сдвиньте карту, чтобы перекрестие встало на объект</p>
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
        {full && !picking && !emptyTap && (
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
            <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none]">
              {chip('all', 'Все')}
              {chip('todo', 'Осталось')}
              {chip('done', 'Проверено')}
              {chip('unknown', 'Не определить')}
              {chip('new', 'Добавлены')}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-24">
            {groups.map((g) => (
              <section key={g.address + g.cards[0].id}>
                <button
                  className="sticky top-0 z-[1] flex w-full items-center gap-2 border-b bg-neutral-50/95 px-4 py-2 text-left text-[13px] font-semibold text-neutral-700 backdrop-blur"
                  onClick={() => {
                    const c = g.cards[0]
                    setSelected(pointKey(c.lat, c.lon))
                    api.current?.focus(c.lat, c.lon, 18)
                  }}
                >
                  <span className="flex-1 truncate">{g.address || 'Без адреса'}</span>
                  {g.cards.some((c) => c.byPoint) && <span className="rounded border border-neutral-300 px-1.5 text-[11px] font-normal">по точке</span>}
                </button>
                {g.cards.map((c) => {
                  const s = states.get(c.id)!
                  const lm = lastMark.get(c.id)
                  return (
                    <button key={c.id} onClick={() => openCard(c.id)} className="flex w-full items-center gap-3 border-b px-4 py-3 text-left active:bg-neutral-100">
                      <StatusIcon state={s} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[15px] font-medium">{c.name}</div>
                        <div className="truncate text-xs text-muted-foreground">
                          {c.rows.map((r) => short(r.kind)).join(' · ')} · {c.id}
                        </div>
                        {lm && isDone(s) && (
                          <div className="truncate text-xs text-neutral-600">
                            {lm.label}, {when(lm.ts)}
                          </div>
                        )}
                      </div>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                    </button>
                  )
                })}
              </section>
            ))}
            {visibleAdded.length > 0 && (
              <section>
                <div className="sticky top-0 z-[1] border-b bg-neutral-50/95 px-4 py-2 text-[13px] font-semibold text-neutral-700">Добавлены на месте</div>
                {visibleAdded.map((a) => (
                  <AddedRow key={a.id} a={a} onClick={() => setDraft({ edit: a })} />
                ))}
              </section>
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
        index={index}
        total={cards.length}
        marks={marks}
        position={me}
        onClose={() => route.back({ city: code })}
        onStep={step}
        onShowOnMap={showOnMap}
      />
      <Drawer open={!!pointCards} onOpenChange={(v) => !v && setPointCards(null)}>
        <DrawerContent className="max-h-[80dvh]">
          <DrawerHeader className="text-left">
            <DrawerTitle>{pointCards?.[0]?.address}</DrawerTitle>
          </DrawerHeader>
          <div className="overflow-y-auto pb-6">
            {pointCards?.map((c) => (
              <button
                key={c.id}
                className="flex w-full items-center gap-3 border-t px-4 py-3 text-left active:bg-neutral-100"
                onClick={() => {
                  setPointCards(null)
                  openCard(c.id)
                }}
              >
                <StatusIcon state={states.get(c.id)!} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-medium">{c.name}</div>
                  <div className="truncate text-xs text-muted-foreground">{c.rows.map((r) => short(r.kind)).join(' · ')}</div>
                </div>
                <ChevronRight className="size-4 text-muted-foreground" />
              </button>
            ))}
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
          if (d.lat != null && d.lon != null) setTimeout(() => api.current?.focus(d.lat!, d.lon!, 18), 300)
        }}
        onLocate={locateFor}
      />
      <HelpDrawer open={help} onOpenChange={setHelp} />
    </div>
  )
}

function useCard(code: string) {
  const go = useRoute((s) => s.go)
  return useCallback((id: string) => go({ city: code, card: id }), [go, code])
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
          {short(a.kind)}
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
