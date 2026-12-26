export type Row = Record<string, any>
export type Amounts = Record<string, number>
export interface Config extends Row {
  preset: string
  size: string
  seed: number
  founders: number
  initialPeople: number
  startYear: number
}
export interface Region extends Row {
  id: number
  polity: number
  tile: number
  area: number
  F: number
  W: number
  T: number
  temp: number
  rain: number
  resources: Amounts
  neighbors: number[]
}
export interface Settlement extends Row {
  id: number
  name: string
  tile: number
  region: number
  polity: number
  n: number
  groups: Group[]
  stock: Amounts
  price: Amounts
  cash: number
  port: boolean
  open: boolean
  infra: number
  happiness: number
  coverage: number
  capacity: number
  farm: number
  kind: string
  army: number
  ledger: Row
}
export interface Group extends Row {
  id: number
  n: number
  cash: number
  culture: number
  faith: number
}
export interface Polity extends Row {
  id: number
  name: string
  kind: string
  system: string
  capital: number
  tech: string[]
  mod: Amounts
  progress: Amounts
  treasury: number
  debt: number
  policy: Row
  cohesion: number
  legitimacy: number
  leader: number
  dead?: number
}
export interface Person extends Row {
  id: number
  name: string
  polity: number
  birth: number
  dead?: number
}
export interface Route extends Row {
  id: number
  a: number
  b: number
  sea: boolean
  cost: number
  path: number[]
}
export interface World extends Row {
  day: number
  seq: number
  seed: number
  preset: string
  config: Config
  rules: Config
  highWater: number
  ids: Amounts
  map: Row
  regions: Region[]
  cities: Settlement[]
  polities: Polity[]
  people: Person[]
  routes: Route[]
  relations: Row[]
  wars: Row[]
  cultures: Row[]
  faiths: Row[]
  events: Row[]
  effects: Row[]
  auto: Row[]
  months: Row[]
  years: Row[]
}
export function nextId(w: World, key: string) {
  return (w.ids[key] = (w.ids[key] || 0) + 1)
}
export function emit(w: World, type: string, data: Row = {}): number {
  const e: Row = { ...data, id: nextId(w, 'event'), day: w.day, seq: w.seq, type }
  w.events.push(e)
  w.first[type] ??= e
  return e.id
}
export const clip = (v: number, min = 0, max = 1) => Math.max(min, Math.min(max, v))
export const fixed = (v: number) => Math.round(v * 1e6) / 1e6
export const alive = (p: Row) => p.dead == null
export const locked = (w: World, polity: number, key: string) =>
  w.effects.some((e) => e.op === 'policy' && e.polity === polity && Object.hasOwn(e.set, key))
export function rand32(
  seed: string | number,
  day: number,
  subsystem: string,
  entity: string | number,
  purpose: string,
  draw = 0,
) {
  const label = JSON.stringify([String(seed).normalize('NFC'), day, subsystem, String(entity), purpose, draw])
  let h = 2166136261
  for (let i = 0; i < label.length; i++) {
    if (label.charCodeAt(i) > 127) {
      h = 2166136261
      for (const b of new TextEncoder().encode(label)) h = Math.imul(h ^ b, 16777619)
      break
    }
    h = Math.imul(h ^ label.charCodeAt(i), 16777619)
  }
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return (h ^ (h >>> 16)) >>> 0
}
export const random = (w: World, system: string, id: number | string, purpose: string, draw = 0) =>
  rand32(w.seed, w.day, system, id, purpose, draw) / 4294967296
