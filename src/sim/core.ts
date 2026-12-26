import { config, check, integer, inputs, type Cursor } from './config'
import { emit, alive, type World, type Row, type Config } from './state'
import { generate, climate, environment, expireDisasters } from './geo'
import { initEconomy, economyMonth, migrate, births, expand, cashTotal } from './economy'
import {
  initSociety,
  societyDay,
  battle,
  societyMonth,
  societyQuarter,
  societyYear,
  cleanup,
} from './society'
import { applyCommand, end, runRules } from './commands'
import { sample, population } from './metrics'
export { applyCommand, population }
export function createWorld(
  preset: string | Config = 'river',
  overrides: Row = {},
  progress?: (stage: string) => void,
) {
  const c = typeof preset === 'string' ? config(preset, overrides) : config(preset.preset, inputs(preset))
  const w = {
    config: c,
    rules: { ...c },
    seed: c.seed,
    preset: c.preset,
    day: 0,
    seq: 0,
    highWater: c.initialPeople,
    ids: {},
    map: {},
    regions: [],
    cities: [],
    polities: [],
    people: [],
    routes: [],
    relations: [],
    wars: [],
    cultures: [],
    faiths: [],
    events: [],
    effects: [],
    auto: [],
    months: [],
    years: [],
    first: {},
    external: 0,
    issued: 0,
    inventions: {},
  } as unknown as World
  progress?.('生成地形与流域')
  generate(w)
  progress?.('安置营地与人口')
  initSociety(w)
  initEconomy(w)
  w.initialCash = cashTotal(w)
  check(population(w) === c.initialPeople, '创世人口不符')
  sample(w)
  return w
}
export function invariant(w: World, full = true) {
  const total = cashTotal(w)
  check(
    Number.isSafeInteger(total) && total === w.initialCash + w.external + w.issued,
    '第 ' + w.day + ' 日现金差额 ' + (total - w.initialCash - w.external - w.issued),
  )
  for (const c of w.cities) {
    integer(c.n)
    integer(c.cash)
    check(c.groups.reduce((n, g) => n + g.n, 0) === c.n, '人口不平 ' + c.name + ' ' + w.day)
    for (const g of c.groups) {
      integer(g.n)
      integer(g.cash)
    }
    if (full) {
      check(
        !c.n || (w.map.heightMap[c.tile] > 0 && w.polities[c.polity - 1] && alive(w.polities[c.polity - 1]!)),
        '聚落归属无效 ' + c.id,
      )
      for (const k in c.stock) integer(c.stock[k]!)
    }
  }
  for (const p of w.polities) {
    integer(p.treasury)
    if (full && alive(p)) check(w.cities[p.capital - 1]?.polity === p.id, '首府归属无效 ' + p.id)
  }
}
export function advanceOneDay(w: World) {
  const d = ++w.day,
    o = w.events.length
  w.seq = 0
  if (w.effects.length) for (const e of w.effects.slice()) if (e.until != null && e.until < d) end(w, e.id)
  if (w.weatherEndpoints?.length) expireDisasters(w)
  if (d % 30 === 1) climate(w)
  societyDay(w)
  if (d % 30 === 0) {
    battle(w)
    economyMonth(w)
    societyMonth(w)
    if (d % 90 === 0) {
      migrate(w)
      societyQuarter(w)
    }
    if (d % 360 === 0) {
      births(w)
      societyYear(w)
      expand(w)
      environment(w)
    }
    cleanup(w)
  }
  if (w.auto.length) runRules(w, w.events.slice(o))
  if (d % 30 === 0) {
    invariant(w, d % 360 === 0)
    sample(w)
  }
  if (d % 30 === 0 || w.events.length !== o) {
    w.extinct = population(w) === 0
    if (w.extinct && !w.first.extinction) emit(w, 'extinction', { severity: 3 })
  }
  return w
}
export function advance(w: World, target: number, step?: (w: World) => void) {
  integer(target, w.day)
  while (w.day < target) {
    advanceOneDay(w)
    step?.(w)
    if (w.extinct || w.seaWarning) break
  }
  return w
}
export function project(w: World, full = true) {
  const view = { ...w, events: w.events.slice(-5000), years: w.years.slice(-1000) } as World
  if (!full) {
    view.map = { revision: w.map.revision }
    view.regions = w.regions.map((r) => ({ ...r, tiles: undefined }))
  }
  return view
}
export const restore = (w: World) => structuredClone(w)
export type { World, Cursor }
