import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useRef } from 'react'
import type { CardState, MapData } from '@/lib/types'

export interface MapPoint {
  key: string
  lat: number
  lon: number
  state: CardState | 'new' | 'housepart'
  label: string
  /** номер дома под точкой */
  sub?: string
  /** точка вне выбранных кварталов: бледнее */
  dim?: boolean
}

export interface MapApi {
  getCenter: () => [number, number]
  focus: (lat: number, lon: number, zoom?: number) => void
  fit: () => void
  fitTo: (pts: [number, number][]) => void
}

interface Props {
  data: MapData
  points: MapPoint[]
  selected: string
  draft: [number, number] | null
  me: { lat: number; lon: number; acc: number } | null
  underlay: boolean
  /** здания с объектами: 'todo' есть что проверить, 'done' всё проверено */
  houseState: Map<number, 'todo' | 'done'>
  /** выбор точки перекрестием: карта не скользит по инерции после перетаскивания */
  picking?: boolean
  onMoveEnd?: (lat: number, lon: number) => void
  /** здания, у которых номер дома подписан под точкой: их обычную подпись не рисуем */
  taken: Set<number>
  quarters: number[]
  onPoint: (key: string) => void
  onEmpty: (lat: number, lon: number) => void
  onReady: (api: MapApi) => void
}

interface Layers {
  base: L.LayerGroup
  overlay: L.LayerGroup
  houses: L.LayerGroup
  labels: L.LayerGroup
  quarters: L.LayerGroup
  qlabels: L.LayerGroup
  qShapes: { n: number; poly: L.Polygon }[]
  houseShapes: L.Polygon[]
  stateLayer: L.LayerGroup
  buildHouses: (taken: Set<number>) => void
  points: L.LayerGroup
  draft: L.LayerGroup
  me: L.LayerGroup
  tiles: L.TileLayer
}

const WIDTH = { 1: [10, 8], 2: [7, 5], 3: [3, 1.6] } as const
/** Здание без объектов, с непроверенными объектами (белое, чёрный контур) и всё проверено (серое). */
const HOUSE = {
  none: { color: '#a3a3a3', weight: 0.7, fillColor: '#e0e0e0', fillOpacity: 1 },
  todo: { color: '#0a0a0a', weight: 1.2, fillColor: '#ffffff', fillOpacity: 1 },
  done: { color: '#737373', weight: 0.9, fillColor: '#b5b5b5', fillOpacity: 1 },
} as const
const QSTYLE = { off: { color: '#404040', weight: 1.5, dashArray: '5 5' }, on: { color: '#0a0a0a', weight: 3, dashArray: '' } }

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)

export function MapView(props: Props) {
  const el = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const layers = useRef<Layers | null>(null)
  const cb = useRef(props)
  useEffect(() => {
    cb.current = props
  })

  useEffect(() => {
    const d = props.data
    const map = L.map(el.current!, { zoomControl: false, preferCanvas: true, zoomSnap: 0.25, zoomDelta: 0.5, maxZoom: 20 })
    mapRef.current = map
    map.attributionControl.setPrefix(false).addAttribution('© OpenStreetMap')
    const renderer = L.canvas({ padding: 0.5, tolerance: 4 })
    const areaBounds = L.latLngBounds(d.area.flat())
    map.fitBounds(areaBounds, { padding: [12, 12] })
    map.setMinZoom(Math.max(13, map.getZoom() - 1.5))
    map.setMaxBounds(L.latLngBounds(d.bounds).pad(0.4))

    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxNativeZoom: 19, maxZoom: 20, className: 'osm-tiles' })
    const base = L.layerGroup().addTo(map)
    for (const poly of d.water) L.polygon(poly, { renderer, stroke: false, fillColor: '#e3e3e3', fillOpacity: 1, interactive: false }).addTo(base)
    const casings: [L.Polyline, 1 | 2 | 3][] = []
    const fills: [L.Polyline, 1 | 2 | 3][] = []
    for (const k of [3, 2, 1] as const) {
      for (const r of d.roads) if (r.k === k) casings.push([L.polyline(r.c, { renderer, color: '#d4d4d4', interactive: false, lineCap: 'round' }).addTo(base), k])
      for (const r of d.roads) if (r.k === k) fills.push([L.polyline(r.c, { renderer, color: '#ffffff', interactive: false, lineCap: 'round' }).addTo(base), k])
    }
    const houseShapes = d.buildings.map((b) => L.polygon(b.c, { renderer, ...HOUSE.none, interactive: false }).addTo(base))
    const world: [number, number][] = [[85, -179], [85, 179], [-85, 179], [-85, -179]]
    const overlay = L.layerGroup().addTo(map) // маска вне участка и граница: всегда поверх зданий
    L.polygon([world, ...d.area], { renderer, stroke: false, fillColor: '#ffffff', fillOpacity: 0.55, interactive: false }).addTo(overlay)
    for (const ring of d.area) L.polygon(ring, { renderer, color: '#0a0a0a', weight: 3, fill: false, interactive: false }).addTo(overlay)
    const quarters = L.layerGroup().addTo(map) // границы кварталов пунктиром, номера в квадратиках
    const qlabels = L.layerGroup()
    const qShapes: Layers['qShapes'] = []
    for (const q of d.quarters || []) {
      qShapes.push({ n: q.n, poly: L.polygon(q.c, { renderer, ...QSTYLE.off, fill: false, interactive: false }).addTo(quarters) })
      L.marker(q.p, { icon: L.divIcon({ className: 'ql', html: `<span>кв. ${q.n}</span>`, iconSize: [0, 0] }), interactive: false, keyboard: false, zIndexOffset: 5000 }).addTo(qlabels)
    }

    const houses = L.layerGroup()
    const buildHouses = (taken: Set<number>) => {
      houses.clearLayers()
      d.buildings.forEach((b, i) => {
        if (!b.n || !b.p || taken.has(i)) return
        L.marker(b.p, { icon: L.divIcon({ className: 'hn', html: esc(b.n), iconSize: [0, 0] }), interactive: false, keyboard: false }).addTo(houses)
      })
    }
    buildHouses(new Set())
    const stateLayer = L.layerGroup() // серые и белые дома поверх подложки OSM
    const labels = L.layerGroup()
    for (const l of d.labels) {
      const html = `<span style="transform:translate(-50%,-50%) rotate(${l.r}deg)">${esc(l.t)}</span>`
      L.marker(l.p, { icon: L.divIcon({ className: 'sl', html, iconSize: [0, 0] }), interactive: false, keyboard: false }).addTo(labels)
    }
    const points = L.layerGroup().addTo(map)
    const draft = L.layerGroup().addTo(map)
    const me = L.layerGroup().addTo(map)
    layers.current = { base, overlay, houses, labels, quarters, qlabels, qShapes, houseShapes, stateLayer, buildHouses, points, draft, me, tiles }

    const restyle = () => {
      const z = map.getZoom()
      const s = Math.min(2.2, Math.max(0.3, 2 ** (z - 16.5)))
      for (const [l, k] of casings) l.setStyle({ weight: WIDTH[k][0] * s })
      for (const [l, k] of fills) l.setStyle({ weight: WIDTH[k][1] * s })
      map.getContainer().classList.toggle('z-low', z < 16.5)
      map.getContainer().classList.toggle('z-far', z < 16)
      // подписи улиц и номера домов остаются и поверх подложки OSM
      if (z >= 16.25) houses.addTo(map)
      else houses.remove()
      if (z >= 14.75) labels.addTo(map)
      else labels.remove()
      if (z < 17.5) qlabels.addTo(map)
      else qlabels.remove()
    }
    map.on('zoomend', restyle)
    map.on('click', (e: L.LeafletMouseEvent) => cb.current.onEmpty(e.latlng.lat, e.latlng.lng))
    map.on('moveend', () => {
      const c = map.getCenter()
      cb.current.onMoveEnd?.(c.lat, c.lng)
    })
    restyle()
    ;(map as L.Map & { _restyle?: () => void })._restyle = restyle

    const ro = new ResizeObserver(() => map.invalidateSize())
    ro.observe(el.current!)
    cb.current.onReady({
      getCenter: () => {
        map.stop()
        const c = map.getCenter()
        return [c.lat, c.lng]
      },
      focus: (lat, lon, zoom) => {
        map.invalidateSize()
        map.flyTo([lat, lon], zoom ?? 17.25, { duration: 0.5 })
      },
      fit: () => map.fitBounds(areaBounds, { padding: [12, 12] }),
      fitTo: (pts) => pts.length && map.flyToBounds(L.latLngBounds(pts), { padding: [16, 16], duration: 0.4 }),
    })
    return () => {
      ro.disconnect()
      map.remove()
      mapRef.current = null
      layers.current = null
    }
  }, [props.data])

  useEffect(() => {
    const ls = layers.current
    if (!ls) return
    ls.points.clearLayers()
    for (const p of props.points) {
      const sel = p.key === props.selected
      const sub = p.sub && !p.dim ? `<span class="pt-sub">${esc(p.sub)}</span>` : ''
      const html = `<div class="pt pt-${p.state}${sel ? ' pt-sel' : ''}${p.dim && !sel ? ' pt-dim' : ''}">${esc(p.label)}</div>${sub}`
      L.marker([p.lat, p.lon], {
        icon: L.divIcon({ className: 'pt-wrap', html, iconSize: [32, 32], iconAnchor: [16, 16] }),
        zIndexOffset: sel ? 1000 : 0,
        keyboard: false,
      })
        .on('click', () => cb.current.onPoint(p.key))
        .addTo(ls.points)
    }
  }, [props.points, props.selected, props.data])

  useEffect(() => {
    const ls = layers.current
    if (!ls) return
    ls.houseShapes.forEach((h, i) => h.setStyle(HOUSE[props.houseState.get(i) || 'none']))
    ls.stateLayer.clearLayers()
    for (const [i, st] of props.houseState) {
      L.polygon(props.data.buildings[i].c, { ...HOUSE[st], fillOpacity: 0.6, interactive: false }).addTo(ls.stateLayer)
    }
  }, [props.houseState, props.data])

  useEffect(() => {
    layers.current?.buildHouses(props.taken)
  }, [props.taken, props.data])

  useEffect(() => {
    const map = mapRef.current
    if (map) map.options.inertia = !props.picking
  }, [props.picking])

  useEffect(() => {
    const ls = layers.current
    if (!ls) return
    for (const q of ls.qShapes) q.poly.setStyle(props.quarters.includes(q.n) ? QSTYLE.on : QSTYLE.off)
  }, [props.quarters, props.data])

  useEffect(() => {
    const ls = layers.current
    if (!ls) return
    ls.draft.clearLayers()
    if (props.draft) {
      L.marker(props.draft, { icon: L.divIcon({ className: 'pt-wrap', html: '<div class="pt pt-draft">+</div>', iconSize: [32, 32], iconAnchor: [16, 16] }), interactive: false }).addTo(ls.draft)
    }
  }, [props.draft, props.data])

  useEffect(() => {
    const ls = layers.current
    if (!ls) return
    ls.me.clearLayers()
    if (props.me) {
      L.circle([props.me.lat, props.me.lon], { radius: props.me.acc, color: '#0a0a0a', weight: 1, opacity: 0.4, fillColor: '#0a0a0a', fillOpacity: 0.06, interactive: false }).addTo(ls.me)
      L.circleMarker([props.me.lat, props.me.lon], { radius: 7, color: '#ffffff', weight: 3, fillColor: '#0a0a0a', fillOpacity: 1, interactive: false }).addTo(ls.me)
    }
  }, [props.me, props.data])

  useEffect(() => {
    const map = mapRef.current
    const ls = layers.current
    if (!map || !ls) return
    if (props.underlay) {
      ls.tiles.addTo(map)
      ls.base.remove()
      ls.stateLayer.addTo(map)
    } else if (!map.hasLayer(ls.base)) {
      ls.tiles.remove()
      ls.stateLayer.remove()
      ls.overlay.remove()
      ls.quarters.remove()
      ls.base.addTo(map)
      ls.overlay.addTo(map)
      ls.quarters.addTo(map)
    }
    ;(map as L.Map & { _restyle?: () => void })._restyle?.()
  }, [props.underlay, props.data])

  return <div ref={el} className="size-full" />
}
