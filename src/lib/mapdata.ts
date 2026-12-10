import { useEffect, useState } from 'react'
import type { CityInfo, MapData } from './types'
import { inPolygon, meters } from './util'

const cache = new Map<string, Promise<unknown>>()

function load<T>(file: string): Promise<T> {
  if (!cache.has(file)) {
    const p = fetch(`${import.meta.env.BASE_URL}data/${file}`).then((r) => {
      if (!r.ok) throw new Error(file)
      return r.json()
    })
    p.catch(() => cache.delete(file))
    cache.set(file, p)
  }
  return cache.get(file) as Promise<T>
}

function useLoad<T>(file: string | null): T | null {
  const [data, setData] = useState<{ file: string; value: T } | null>(null)
  useEffect(() => {
    if (!file) return
    let alive = true
    load<T>(file).then((value) => alive && setData({ file, value })).catch(() => {})
    return () => {
      alive = false
    }
  }, [file])
  return data && data.file === file ? data.value : null
}

export const useMapData = (code: string | null) => useLoad<MapData>(code ? `map_${code}.json` : null)
export const useCities = () => useLoad<CityInfo[]>('cities.json')

/** Адрес здания под точкой или ближайшего в 40 м. */
export function nearestAddress(data: MapData, lat: number, lon: number): string {
  let best = ''
  let bestD = 40
  for (const b of data.buildings) {
    if (!b.a) continue
    if (inPolygon([lat, lon], b.c)) return b.a
    if (b.p) {
      const d = meters([lat, lon], b.p)
      if (d < bestD) {
        bestD = d
        best = b.a
      }
    }
  }
  return best
}
