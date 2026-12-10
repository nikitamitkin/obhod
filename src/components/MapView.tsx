import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useRef } from 'react'
import type { CardState, MapData } from '@/lib/types'

export interface MapPoint {
  key: string
  lat: number
  lon: number
  state: CardState | 'new'
  label: string
}

export interface MapApi {
  getCenter: () => [number, number]
  focus: (lat: number, lon: number, zoom?: number) => void
  fit: () => void
}

interface Props {
  data: MapData
  points: MapPoint[]
  selected: string
  draft: [number, number] | null
  me: { lat: number; lon: number; acc: number } | null
  underlay: boolean
  onPoint: (key: string) => void
  onEmpty: (lat: number, lon: number) => void
  onReady: (api: MapApi) => void
}

interface Layers {
  base: L.LayerGroup
  overlay: L.LayerGroup
  houses: L.LayerGroup
  labels: L.LayerGroup
  points: L.LayerGroup
  draft: L.LayerGroup
  me: L.LayerGroup
  tiles: L.TileLayer
}

const WIDTH = { 1: [10, 8], 2: [7, 5], 3: [3, 1.6] } as const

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
    for (const b of d.buildings) L.polygon(b.c, { renderer, color: '#a3a3a3', weight: 0.7, fillColor: '#e0e0e0', fillOpacity: 1, interactive: false }).addTo(base)
    const world: [number, number][] = [[85, -179], [85, 179], [-85, 179], [-85, -179]]
    const overlay = L.layerGroup().addTo(map) // маска вне участка и граница: всегда поверх зданий
    L.polygon([world, ...d.area], { renderer, stroke: false, fillColor: '#ffffff', fillOpacity: 0.55, interactive: false }).addTo(overlay)
    for (const ring of d.area) L.polygon(ring, { renderer, color: '#0a0a0a', weight: 3, fill: false, interactive: false }).addTo(overlay)

    const houses = L.layerGroup()
    for (const b of d.buildings) {
      if (!b.n || !b.p) continue
      L.marker(b.p, { icon: L.divIcon({ className: 'hn', html: esc(b.n), iconSize: [0, 0] }), interactive: false, keyboard: false }).addTo(houses)
    }
    const labels = L.layerGroup()
    for (const l of d.labels) {
      const html = `<span style="transform:translate(-50%,-50%) rotate(${l.r}deg)">${esc(l.t)}</span>`
      L.marker(l.p, { icon: L.divIcon({ className: 'sl', html, iconSize: [0, 0] }), interactive: false, keyboard: false }).addTo(labels)
    }
    const points = L.layerGroup().addTo(map)
    const draft = L.layerGroup().addTo(map)
    const me = L.layerGroup().addTo(map)
    layers.current = { base, overlay, houses, labels, points, draft, me, tiles }

    const restyle = () => {
      const z = map.getZoom()
      const s = Math.min(2.2, Math.max(0.3, 2 ** (z - 16.5)))
      for (const [l, k] of casings) l.setStyle({ weight: WIDTH[k][0] * s })
      for (const [l, k] of fills) l.setStyle({ weight: WIDTH[k][1] * s })
      map.getContainer().classList.toggle('z-low', z < 16.5)
      const under = map.hasLayer(tiles)
      if (z >= 16.25 && !under) houses.addTo(map)
      else houses.remove()
      if (z >= 14.75 && !under) labels.addTo(map)
      else labels.remove()
    }
    map.on('zoomend', restyle)
    map.on('click', (e: L.LeafletMouseEvent) => cb.current.onEmpty(e.latlng.lat, e.latlng.lng))
    restyle()
    ;(map as L.Map & { _restyle?: () => void })._restyle = restyle

    const ro = new ResizeObserver(() => map.invalidateSize())
    ro.observe(el.current!)
    cb.current.onReady({
      getCenter: () => {
        const c = map.getCenter()
        return [c.lat, c.lng]
      },
      focus: (lat, lon, zoom) => map.flyTo([lat, lon], Math.max(zoom ?? 18, map.getZoom()), { duration: 0.5 }),
      fit: () => map.fitBounds(areaBounds, { padding: [12, 12] }),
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
      const html = `<div class="pt pt-${p.state}${sel ? ' pt-sel' : ''}">${esc(p.label)}</div>`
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
    } else if (!map.hasLayer(ls.base)) {
      ls.tiles.remove()
      ls.overlay.remove()
      ls.base.addTo(map)
      ls.overlay.addTo(map)
    }
    ;(map as L.Map & { _restyle?: () => void })._restyle?.()
  }, [props.underlay, props.data])

  return <div ref={el} className="size-full" />
}
