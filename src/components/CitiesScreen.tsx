import { ChevronRight } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Progress } from '@/components/ui/progress'
import { buildCards, cardState, isDone, latestByRow, phoneMarks } from '@/lib/derive'
import { CITY_CODES } from '@/lib/kinds'
import { useCities, useMapData } from '@/lib/mapdata'
import { useRoute } from '@/lib/route'
import { useStore } from '@/lib/store'
import type { MapData } from '@/lib/types'
import { plural } from '@/lib/util'
import { AppMenu, SyncButton } from './bits'
import { HelpDrawer } from './HelpDrawer'

function AreaThumb({ code }: { code: string }) {
  const data = useMapData(code)
  return <div className="aspect-[4/3] w-28 shrink-0 overflow-hidden rounded-lg border bg-neutral-100">{data && <Thumb data={data} />}</div>
}

function Thumb({ data }: { data: MapData }) {
  const { paths, outline, vb } = useMemo(() => {
    const pts = data.area.flat()
    const lat0 = pts.reduce((s, p) => s + p[0], 0) / pts.length
    const k = Math.cos((lat0 * Math.PI) / 180)
    const xs = pts.map((p) => p[1] * k)
    const ys = pts.map((p) => -p[0])
    const pad = 0.0015
    const minX = Math.min(...xs) - pad
    const minY = Math.min(...ys) - pad
    const w = Math.max(...xs) - minX + pad
    const h = Math.max(...ys) - minY + pad
    const proj = (ring: [number, number][]) => ring.map((p) => `${(p[1] * k - minX).toFixed(5)},${(-p[0] - minY).toFixed(5)}`).join(' ')
    return {
      paths: data.buildings.map((b) => proj(b.c)),
      outline: data.area.map(proj),
      vb: `0 0 ${w.toFixed(5)} ${h.toFixed(5)}`,
    }
  }, [data])
  return (
    <svg viewBox={vb} preserveAspectRatio="xMidYMid slice" className="size-full">
      {paths.map((p, i) => (
        <polygon key={i} points={p} fill="#d4d4d4" />
      ))}
      {outline.map((p, i) => (
        <polygon key={i} points={p} fill="none" stroke="#0a0a0a" strokeWidth="0.00018" />
      ))}
    </svg>
  )
}

export function CitiesScreen() {
  const cities = useCities()
  const objects = useStore((s) => s.objects)
  const marks = useStore((s) => s.marks)
  const queue = useStore((s) => s.queue)
  const user = useStore((s) => s.user)
  const parked = useStore((s) => s.parked)
  const go = useRoute((s) => s.go)
  const [help, setHelp] = useState(false)
  const latest = useMemo(() => latestByRow(phoneMarks(marks, queue, user, parked)), [marks, queue, user, parked])

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-10 flex h-14 items-center gap-1 border-b bg-background/95 pr-1 pl-4 backdrop-blur">
        <h1 className="flex-1 text-lg font-semibold">Живой обход</h1>
        <SyncButton />
        <AppMenu onHelp={() => setHelp(true)} />
      </header>
      <main className="space-y-3 p-4">
        <p className="text-sm text-muted-foreground">Выберите город. В каждом один участок в центре.</p>
        {!cities && <p className="py-8 text-center text-sm text-muted-foreground">Загружаем карты участков…</p>}
        {cities && objects.length === 0 && <p className="text-sm text-muted-foreground">Загружаем список объектов…</p>}
        {(cities || []).map((c) => {
          const cards = buildCards(objects, c.city)
          // как внутри города: «не определить» не считается проверенным
          const done = cards.filter((card) => {
            const s = cardState(card, latest)
            return isDone(s) && s !== 'unknown'
          }).length
          return (
            <button
              key={c.code}
              onClick={() => go({ city: CITY_CODES[c.city] || c.code })}
              className="flex w-full items-center gap-4 rounded-xl border bg-card p-3 text-left transition-colors active:bg-muted"
            >
              <AreaThumb code={c.code} />
              <div className="min-w-0 flex-1">
                <div className="text-base font-semibold">{c.city}</div>
                <div className="mt-0.5 text-sm text-muted-foreground">
                  {cards.length} {plural(cards.length, 'объект', 'объекта', 'объектов')}, проверено {done}
                </div>
                <Progress value={cards.length ? (100 * done) / cards.length : 0} className="mt-2 h-1.5" />
              </div>
              <ChevronRight className="size-5 text-muted-foreground" />
            </button>
          )
        })}
        {objects.length === 0 && <p className="text-sm text-muted-foreground">Список объектов загружается…</p>}
      </main>
      <HelpDrawer open={help} onOpenChange={setHelp} />
    </div>
  )
}
