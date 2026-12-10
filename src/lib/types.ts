export type Status = 'есть' | 'нет' | 'не определить'
export const STATUSES: Status[] = ['есть', 'нет', 'не определить']

export interface User {
  login: string
  role: 'admin' | 'volunteer' | 'test' | string
  label: string
}

/** Строка обхода: организация × вид объекта. */
export interface Obj {
  id: string
  card: string
  order: number
  city: string
  address: string
  name: string
  kind: string
  type: string
  lat: number
  lon: number
  byPoint: boolean
}

/** Карточка: одна организация по одному адресу, по строке на каждый её вид. */
export interface Card {
  id: string
  city: string
  order: number
  address: string
  name: string
  byPoint: boolean
  lat: number
  lon: number
  rows: Obj[]
  /** Вопросы карточки: строки списка, а у магазинов и кафе все четыре вида торговли и питания. */
  slots: Slot[]
}

/** Вопрос в карточке. id строки списка или «карточка:код вида», если такого вида у карточки в списке нет. */
export interface Slot {
  id: string
  kind: string
  type: string
  listed: boolean
  retail: boolean
}

export interface Mark {
  op: string
  ts: number
  login: string
  label: string
  id: string
  card: string
  status: Status
  comment: string
  fixName: string
  fixAddress: string
  pending?: boolean
}

export interface Added {
  op: string
  ts: number
  login: string
  label: string
  id: string
  city: string
  kind: string
  type: string
  name: string
  address: string
  lat: number
  lon: number
  comment: string
  deleted: boolean
  pending?: boolean
}

export interface MarkOp {
  type: 'mark'
  op: string
  ts: number
  city: string
  card: string
  items: { id: string; status: Status }[]
  comment: string
  fixName: string
  fixAddress: string
  lat?: number
  lon?: number
}

export interface AddOp {
  type: 'add'
  op: string
  ts: number
  id: string
  city: string
  kind: string
  objType: string
  name: string
  address: string
  lat: number
  lon: number
  comment: string
}

export interface RemoveOp {
  type: 'remove'
  op: string
  ts: number
  id: string
  city: string
}

export type Op = MarkOp | AddOp | RemoveOp

export interface MapBuilding {
  c: [number, number][]
  n?: string
  p?: [number, number]
  a?: string
}

export interface MapData {
  city: string
  code: string
  bounds: [[number, number], [number, number]]
  area: [number, number][][]
  buildings: MapBuilding[]
  roads: { c: [number, number][]; k: 1 | 2 | 3 }[]
  water: [number, number][][][]
  labels: { t: string; p: [number, number]; r: number }[]
  /** кварталы участка между проезжими улицами: по ним пары делят участок */
  quarters: { n: number; c: [number, number][]; p: [number, number] }[]
  attribution: string
}

export interface CityInfo {
  city: string
  code: string
  center: [number, number]
  streets: string[]
}

/** Несохранённые ответы карточки: живут в телефоне, пока волонтёр не сохранит или не сбросит их. */
export interface Draft {
  st: Record<string, Status | undefined>
  comment: string
  fixName: string
  fixAddress: string
}

export type CardState = 'todo' | 'partial' | 'yes' | 'no' | 'unknown' | 'mixed'
