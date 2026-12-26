import { test, expect } from 'vitest'
import { canonicalState } from '../src/archive/codec'
import { generate, headwaters, pathfind, findPath, climate } from '../src/sim/geo'
import { metals } from '../src/sim/geo/water'
import { neighbor } from '../src/sim/geo/grid'
import { config } from '../src/sim/config'
import { createWorld, applyCommand, invariant, advance, population, type World } from '../src/sim/core'
import { cashTotal } from '../src/sim/economy'
import type { Row } from '../src/sim/state'

function inspect(w: World) {
  const { heightMap: h, width: W, height: H, region: ids, flow, rain, river, baseTemp } = w.map
  const checked = new Uint8Array(h.length)
  let sum = 0,
    n = 0,
    streams = 0
  for (let i = 0; i < h.length; i++) {
    sum += baseTemp[i]
    if (h[i] <= 0) {
      if (ids[i]) throw Error('海格意外有陆区 ' + i)
      continue
    }
    if (!ids[i] || !w.regions[ids[i] - 1]) throw Error('缺陆区 ' + i)
    if (rain[i] < 0 || rain[i] > 4500 || h[i] > 6000) throw Error('数值越界 ' + i)
    n++
    if (!river[i]) continue
    streams++
    let p = i
    while (h[p] > 0 && !checked[p]) {
      checked[p] = 1
      const j = flow[p]
      if (j < 0 || ![0, 1, 2, 3].some((d) => neighbor(p, d, W, W * H) === j))
        throw Error('断水 ' + p + '→' + j)
      p = j
    }
    if (checked[p] === 1) throw Error('水系自环 ' + i)
    p = i
    while (checked[p] === 1) {
      checked[p] = 2
      p = flow[p]
    }
  }
  expect(n).toBe(w.map.land)
  expect(sum / (W * H * 100)).toBeCloseTo(w.config.meanTemp, 6)
  if (w.preset === 'dawn' || w.preset === 'machine')
    expect(Math.abs(n - (W * H - Math.round(w.config.ocean * W * H)))).toBeLessThanOrEqual(1)
  expect(streams).toBeGreaterThan(0)
  expect(
    w.regions.every(
      (r) =>
        r.area >= 0 && r.count > 0 && r.neighbors.every((id) => w.regions[id - 1]?.neighbors.includes(r.id)),
    ),
  ).toBe(true)
  for (const key of metals)
    expect(
      w.regions.some((r) => r.resources[key]! > 0),
      '缺 ' + key,
    ).toBe(true)
  expect(population(w)).toBe(w.config.initialPeople)
  expect(new Set(w.cities.map((c) => c.region)).size).toBe(w.cities.length)
  for (const c of w.cities) {
    const r = w.regions[c.region - 1]!
    expect(h[c.tile]).toBeGreaterThan(0)
    expect(ids[c.tile]).toBe(c.region)
    expect(r.polity).toBe(c.polity)
    if (w.preset === 'dawn' || w.preset === 'river') {
      expect(0.45 * c.n * 2.5 * (0.7 + 0.3 * r.T)).toBeGreaterThanOrEqual(c.n)
      expect(r.area * 180 * (0.2 + 0.8 * r.T) * (0.4 + 0.6 * r.W) * (0.6 + 0.4 * r.F)).toBeGreaterThanOrEqual(
        1.1 * c.n,
      )
    }
  }
}
function geo(preset: string, opts: Row = {}) {
  const c = config(preset, opts)
  const w = {
    config: c,
    rules: { ...c },
    seed: c.seed,
    preset,
    day: 0,
    seq: 0,
    ids: {},
    effects: [],
    events: [],
    first: {},
  } as unknown as World
  generate(w)
  return w
}
test('W01 三档、四剧场、十二种子地貌、连通水系和初始人口', () => {
  for (const [preset, size, seed] of [
    ['dawn', 'small', 0],
    ['dawn', 'standard', 20261226],
    ['dawn', 'large', 4294967295],
    ['river', 'small', 713],
    ['strait', 'small', 4125],
    ['machine', 'standard', 9901],
  ] as const) {
    const w = createWorld(preset, { size, seed })
    inspect(w)
    const a = canonicalState(w),
      b = canonicalState(createWorld(preset, { size, seed }))
    console.info('geo', preset, size, seed, w.map.land, w.regions.length, a)
    expect(a).toEqual(b)
    if (preset === 'river') {
      expect(w.regions[w.cities[0]!.region - 1]!.T).toBeGreaterThanOrEqual(0.9)
      expect(headwaters(w, w.cities[0]!.region).length).toBeGreaterThan(1)
      for (const c of w.cities.slice(1, 3)) expect(pathfind(w, w.cities[0]!, c, false)).toBeTruthy()
    }
    if (preset === 'strait') {
      const a = w.cities[0]!,
        b = w.cities[6]!
      expect(pathfind(w, a, b, false)).toBeNull()
      const route = pathfind(w, a, b, true)
      expect(route).toBeTruthy()
      expect(route!.path.slice(1, -1).every((i) => w.map.heightMap[i] <= 0)).toBe(true)
    }
    if (preset === 'machine') {
      const zones = w.cities.flatMap((c) => c.hinterland)
      expect(new Set(zones).size).toBe(zones.length)
      expect(
        w.cities.every(
          (c) => c.hinterland.reduce((n: number, id: number) => n + w.regions[id - 1]!.area, 0) >= 400,
        ),
      ).toBe(true)
    }
  }
  for (let seed = 20261227; seed <= 20261237; seed++) {
    const w = geo('dawn', { seed })
    inspect(w)
    console.info('seed', seed, w.map.land, w.regions.length)
  }
}, 180000)

test('W02 极端海洋与人口、零值、错误参数、有限可达性', () => {
  for (const ocean of [0.3, 0.85]) {
    const w = geo('dawn', { ocean, researchRate: 0, disasters: 0, warAllowed: false })
    expect(w.map.land).toBe(131072 - Math.round(ocean * 131072))
    expect(w.rules.researchRate).toBe(0)
    expect(w.rules.warAllowed).toBe(false)
  }
  expect(() => geo('dawn', { ocean: 0.95 })).toThrow()
  expect(() => geo('dawn', { initialPeople: 1e10 })).toThrow(/营地/)
  expect(() => geo('dawn', { initialPeople: 50 })).toThrow()
})
test('W03 圆柱跨缝、跨岸填海、陆桥与道路、回退保护', () => {
  const w = createWorld('strait'),
    a = w.cities[0]!,
    b = w.cities[6]!
  const root = canonicalState(w),
    cash = cashTotal(w),
    row = 64 * w.map.width
  const fill = {
    op: 'terrain',
    tool: 'land',
    runs: [
      [row, 1],
      [row + 107, 42],
      [row + 255, 1],
    ],
    value: 45,
  }
  expect(() => applyCommand(w, [{ ...fill, runs: [[row + 255, 2]] }])).toThrow()
  const v = applyCommand(w, [fill])
  invariant(v)
  expect(findPath(v, row, row + 255)?.path).toEqual([row, row + 255])
  const road = findPath(v, a.tile, b.tile, false, true),
    trail = findPath(v, a.tile, b.tile, false, false)
  expect(road).toBeTruthy()
  expect(road!.cost).toBeLessThan(trail!.cost)
  expect(v.map.revision).toBe(w.map.revision + 1)
  expect(v.map.land).toBeGreaterThan(w.map.land)
  expect(cashTotal(v)).toBe(cash)
  expect(population(v)).toBe(population(w))
  expect(canonicalState(w)).toEqual(root)
  const back = applyCommand(v, [{ op: 'terrain', tool: 'sea', runs: [[row + 124, 5]], value: 40 }])
  invariant(back)
  expect(findPath(back, a.tile, b.tile)).toBeNull()
  expect(advance(back, 60).day).toBe(60)
}, 90000)
test('W03 淹城拒绝、安置、震后账与地图版本', () => {
  const w = createWorld('river'),
    s = w.cities[0]!,
    cash = cashTotal(w),
    root = canonicalState(w)
  const sea = { op: 'terrain', tool: 'sea', runs: [[s.tile, 1]], value: 6 }
  expect(() => applyCommand(w, [sea])).toThrow(/居民/)
  expect(canonicalState(w)).toEqual(root)
  const v = applyCommand(w, [{ ...sea, relocation: 'move' }])
  invariant(v)
  expect(v.cities[0]!.tile).not.toBe(s.tile)
  expect(population(v)).toBe(4800)
  expect(cashTotal(v)).toBe(cash)
  const l = applyCommand(w, [{ op: 'seaLevel', value: 1, relocation: 'move' }])
  expect(l.seaLevel).toBe(1)
  invariant(l)
  expect(v.map.heightMap[s.tile]).toBeLessThan(0)
})
test('W03 流域少雨、有效日、排他影响与森林再生', () => {
  const w = createWorld('river'),
    id = w.cities[0]!.region
  const source = headwaters(w, id)
  const v = applyCommand(w, [{ op: 'weather', regionIds: source, rainFactor: 0.25, days: 30 }])
  const other = w.regions.find((r) => !source.includes(r.id) && !r.river && r.id !== id)!
  w.day = v.day = 1
  climate(w)
  climate(v)
  expect(v.regions[id - 1]!.W).toBeLessThan(w.regions[id - 1]!.W)
  expect(v.regions[other.id - 1]!.rain).toBe(other.rain)
  expect(v.regions[source[0]! - 1]!.rain).toBeCloseTo(w.regions[source[0]! - 1]!.rain * 0.25, 5)
  const forest = v.regions.find((r) => r.woodMax > 0 && r.W > 0.5)!
  forest.resources.wood = 0
  advance(v, 31)
  advance(w, 31)
  expect(v.effects.length).toBe(0)
  expect(v.regions[id - 1]!.W).toBeCloseTo(w.regions[id - 1]!.W, 4)
  expect(forest.resources.wood).toBeGreaterThan(0)
})

test('I01 造山、降低、补林、改土、矿量与开河入海，拒绝越界笔触', () => {
  const w = createWorld('river')
  const i = w.map.heightMap.findIndex(
    (h: number, j: number) =>
      h > 400 && h < 2200 && w.map.region[j] && !w.regions[w.map.region[j] - 1]!.polity,
  )
  expect(i).toBeGreaterThan(0)
  const at = (s: World, tool: string, value: number, extra: Row = {}) =>
    applyCommand(s, [{ op: 'terrain', tool, value, runs: [[i, 1]], ...extra }])
  const high = at(w, 'lift', 52)
  expect(high.map.heightMap[i]).toBe(w.map.heightMap[i] + 52)
  const low = at(high, 'lower', 33)
  expect(low.map.heightMap[i]).toBe(w.map.heightMap[i] + 19)
  const grass = at(low, 'forest', 0.99)
  expect(grass.map.forest[i]).toBe(99)
  const field = at(grass, 'fertility', 0.54)
  expect(field.map.fertility[i]).toBe(54)
  const mine = at(field, 'ore', 255, { good: 'copper' }),
    idx = mine.map.region[i] - 1
  expect(mine.regions[idx]!.resources.copper).toBe(field.regions[idx]!.resources.copper! + 255000)
  const source = mine.map.river.findIndex(
    (v: number, t: number) => v > 0 && mine.map.flow[t] >= 0 && mine.map.heightMap[mine.map.flow[t]] <= 0,
  )
  expect(source).toBeGreaterThan(0)
  const mouth = mine.map.flow[source]
  const channel = at(mine, 'river', 1, {
    runs: [
      [Math.min(source, mouth), 1],
      [Math.max(source, mouth), 1],
    ],
  })
  expect(channel.map.flow[source]).toBe(mouth)
  expect(channel.map.river[source]).toBeGreaterThan(0)
  invariant(channel)
  expect(() => at(w, 'ore', 1, { good: 'unobtainium' })).toThrow()
  expect(() => at(w, 'lift', 6001)).toThrow()
  expect(() => at(w, 'forest', 1.01)).toThrow()
  expect(() => at(w, 'river', 1)).toThrow()
  expect(() => at(w, 'fertility', -1)).toThrow()
  expect(() => applyCommand(w, [{ op: 'seaLevel', value: 501 }])).toThrow()
}, 90000)
test('I01 非整月干旱按日结束，同季洪水与山火只取强值', () => {
  const w = createWorld('river'),
    c = w.cities[0]!,
    id = c.region,
    regionIds = [id],
    op = 'disaster'
  const drought = applyCommand(w, [{ op, kind: 'drought', regionIds, strength: 1, days: 2 }])
  expect(advance(drought, 2).regions[id - 1]!.drought).toBe(0.65)
  expect(advance(drought, 3).regions[id - 1]!.drought).toBe(0)
  const flooded = applyCommand(w, [{ op, kind: 'flood', regionIds, strength: 1 }])
  expect(flooded.cities[0]!.stock.food).toBe(c.stock.food! * 0.9)
  const again = applyCommand(flooded, [{ op, kind: 'flood', regionIds, strength: 0.5 }])
  expect(again.cities[0]!.stock.food).toBe(flooded.cities[0]!.stock.food)
  const burn = applyCommand(w, [{ op, kind: 'fire', regionIds, strength: 1 }]),
    wood = w.regions[id - 1]!.resources.wood!
  expect(burn.regions[id - 1]!.resources.wood).toBe(wood - Math.floor(wood * 0.15))
  expect(
    applyCommand(burn, [{ op, kind: 'fire', regionIds, strength: 1 }]).regions[id - 1]!.resources.wood,
  ).toBe(burn.regions[id - 1]!.resources.wood)
})
