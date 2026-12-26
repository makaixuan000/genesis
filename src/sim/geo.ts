import { clip, fixed, emit, rand32, type World, type Region, type Settlement, type Row } from './state'
import { cells, relief, distance, neighbor, Heap } from './geo/grid'
import { drainage, regions, metals } from './geo/water'
import worlds from '../../spec/worlds.json'

const riverNames = ['青汊营地', '石滩营地', '杉渡营地', '谷风营地', '白苇营地', '落井营地']
const portNames = [
  '岬湾港',
  '南麓',
  '青弧',
  '盐岭港',
  '北塔',
  '龙石',
  '平沙港',
  '白浦',
  '风岬',
  '照潮港',
  '云泽',
  '荻原',
]
const toponym = (w: World, id: number) => {
  const a = '衡松星青泠沉泾金琼烟岩泉霜镜长双竹平陇雁楚露红玄白橙灵天广高辰松入落初锦明枫紫丹青苍岱',
    b = '山台丘江阳驿渡港海津峡口原枫陵泽岛泉安都川岸渠坪野漠洼郡湖塔舟汀浦池浦亭枢川谷林镇'
  for (let i = 0; i < 100; i++) {
    const val = rand32(w.seed, 0, 'terrain', id, 'name', i)
    const name =
      a.charAt(val % a.length) + b.charAt((val >>> 9) % b.length) + (w.preset === 'dawn' ? '营地' : '')
    if (!w.cities.some((c) => c.name === name)) return name
  }
  return '北台' + id
}
const landTarget = (p: number) =>
  p === 1 ? [116, 76] : p === 2 ? [116, 44] : p === 3 ? [140, 54] : [140, 84]
export function isCoast(w: World, i: number) {
  const { heightMap: h, width: W } = w.map
  if (h[i] <= 0) return false
  for (let k = 0; k < 4; k++) {
    const j = neighbor(i, k, W, h.length)
    if (j >= 0 && h[j] <= 0) return true
  }
  return false
}
function settle(w: World) {
  const { config, preset, map: m } = w,
    { width: W } = m
  const river = preset === 'river',
    strait = preset === 'strait',
    machine = preset === 'machine',
    advanced = strait || machine
  const per = machine ? 4 : strait ? 3 : 1,
    count = per * config.founders
  const score = (r: Region) =>
    0.35 * r.baseF + 0.25 * r.W + 0.2 * r.T + 0.1 * clip(r.forest / r.area) + 0.1 * Number(r.river)
  const regionsByScore = w.regions
    .filter((r) => r.area > 0)
    .sort((a, b) => score(b) - score(a) || a.id - b.id)
  const coasts: number[] = []
  if (strait) for (let i = 0; i < m.heightMap.length; i++) if (isCoast(w, i)) coasts.push(i)
  let capacity = 0
  for (let i = 0; i < count; i++) {
    const pol = Math.floor(i / per) + 1,
      id = i + 1
    const n = Math.floor(config.initialPeople / count) + Number(i < config.initialPeople % count)
    const anch = river
      ? [
          [m.focusTile % W, 94],
          [107, 48],
          [144, 46],
          [154, 67],
          [111, 80],
          [151, 90],
        ][i]
      : strait
        ? landTarget(pol)
        : null
    let tile = -1,
      r: Region | undefined
    if (strait && i % 3 === 0) {
      let min = Infinity
      for (const t of coasts) {
        if (t % W < 128 !== pol <= 2) continue
        const reg = w.regions[m.region[t] - 1]!
        if (reg.polity || reg.area < 4) continue
        const dist = distance(t, anch![1]! * W + anch![0]!, W)
        if (dist < min) {
          min = dist
          r = reg
          tile = t
        }
      }
    } else {
      let best = -Infinity
      for (const reg of regionsByScore) {
        if (reg.polity) continue
        if (strait && reg.tile % W < 128 !== pol <= 2) continue
        const sustainable = Math.floor(
          (reg.area * 180 * (0.2 + 0.8 * reg.T) * (0.4 + 0.6 * reg.W) * (0.6 + 0.4 * reg.F)) / 1.1,
        )
        if (i === 0 && reg.T >= 0.7) capacity = Math.max(capacity, sustainable)
        if (
          !advanced &&
          (reg.T < 0.7 || sustainable < n || (river && id === 1 && (reg.T < 0.9 || !reg.river)))
        )
          continue
        if (advanced && (reg.T < 0.66 || reg.W < 0.54)) continue
        let dist = 2000,
          home = 0
        for (const other of w.cities) {
          const d = distance(reg.tile, other.tile, W)
          dist = Math.min(dist, d)
          if (other.id === i - (i % per) + 1) home = d
        }
        const desired =
          (machine ? 30 : strait ? 17 : river ? 16 : W * 0.083) * Math.max(0.75, Math.min(1, 50 / count))
        const center = anch ? distance(reg.tile, anch[1]! * W + anch[0]!, W) : 0
        const val =
          (river && id === 1 && m.region[m.focusTile] === reg.id ? 100 : 0) +
          score(reg) +
          (machine ? 0.3 * reg.T : 0) -
          center * (river ? (id === 1 ? 0.3 : 0.054) : 0.012) -
          2 * clip(1 - dist / desired) -
          Math.max(0, home - 45) * 0.03
        if (val > best) {
          best = val
          r = reg
          tile = reg.tile
        }
      }
    }
    if (!r)
      throw new Error(
        '当前地形可安置 ' +
          i +
          ' 个符合生计的营地。单营潜力上限约 ' +
          capacity +
          ' 人，请减少开局人口、调整均温或更换种子。',
      )
    if (river && id === 1 && m.region[m.focusTile] === r.id) tile = m.focusTile
    r.polity = pol
    const name = river ? riverNames[i]! : strait ? portNames[i]! : toponym(w, id)
    const port = advanced && isCoast(w, tile)
    w.cities.push({
      id,
      polity: pol,
      n,
      tile,
      name,
      region: r.id,
      port,
      open: true,
      kind: machine ? 'metropolis' : strait ? 'city' : 'camp',
      hinterland: [r.id],
    } as unknown as Settlement)
  }
  w.ids.city = w.cities.length
  if (advanced) {
    const target = machine ? 400 : 180
    const sorted = w.cities.map((c) =>
      w.regions
        .filter((r) => !r.polity && r.area > 0 && (!strait || r.tile % W < 128 === c.tile % W < 128))
        .map((r) => ({ r, v: distance(c.tile, r.tile, W) / (0.3 + score(r)) }))
        .sort((a, b) => a.v - b.v || a.r.id - b.r.id),
    )
    const areas = w.cities.map((c) => w.regions[c.region - 1]!.area)
    const indexes = w.cities.map(() => 0)
    for (let round = 0; round < 300; round++) {
      let done = true
      for (let i = 0; i < w.cities.length; i++) {
        const c = w.cities[i]!,
          list = sorted[i]!
        if (areas[i]! >= target) continue
        while (indexes[i]! < list.length) {
          const r = list[indexes[i]!]!.r
          indexes[i] = indexes[i]! + 1
          if (r.polity) continue
          r.polity = c.polity
          c.hinterland.push(r.id)
          areas[i] = areas[i]! + r.area
          done = false
          break
        }
      }
      if (done) break
    }
    if (strait)
      for (const r of w.regions)
        if (r.tile % W >= 128) {
          r.hills = false
          r.woodMax = Math.floor(r.woodMax * 0.008)
          r.resources.wood = r.woodMax
        }
  }
}
export function generate(w: World) {
  const cfg = w.config,
    dims = worlds.sizes[cfg.size as keyof typeof worlds.sizes]
  if (
    !dims ||
    !Number.isInteger(cfg.founders) ||
    cfg.founders < 1 ||
    cfg.founders > 300 ||
    cfg.initialPeople < cfg.founders * 50
  )
    throw new Error('地图或人口约束冲突，每个部落至少需要 50 人。')
  w.map = cells(dims[0]!, dims[1]!)
  w.regions = []
  w.cities = []
  relief(w)
  regions(w, drainage(w, true), true)
  settle(w)
  w.warming = 0
  w.seaLevel = 0
  w.seaMM = 0
}
export function headwaters(w: World, regionId: number): number[] {
  return (w.map.upstream[regionId - 1] || []).map((x: number[]) => x[0])
}
export const biomes = ['海洋', '冰川', '裸岩', '荒漠', '寒原', '草原', '灌丛', '温带林', '雨林', '湿地']

function pathCache(m: Row) {
  const n = m.width * m.height,
    continents = new Int32Array(n)
  let index = 0
  for (let i = 0; i < n; i++) {
    if (m.heightMap[i] <= 0 || continents[i]) continue
    const list = [i]
    continents[i] = ++index
    for (let k = 0; k < list.length; k++)
      for (let d = 0; d < 4; d++) {
        const j = neighbor(list[k]!, d, m.width, n)
        if (j < 0 || continents[j] || m.heightMap[j] <= 0) continue
        list.push(j)
        continents[j] = index
      }
  }
  return {
    prev: new Int32Array(n),
    costs: new Float64Array(n),
    closed: new Uint32Array(n),
    seen: new Uint32Array(n),
    hops: new Int32Array(n),
    epoch: 0,
    continents,
  }
}
const pathCaches = new WeakMap<Row, ReturnType<typeof pathCache>>()
/** A* on terrain and port-to-port sea links. All queue keys are integers.
 * Costs are in hundredths of a grid step, then converted to standard scale. */
export function findPath(
  w: World,
  start: number,
  end: number,
  sea = false,
  road = false,
  excavate = false,
): { cost: number; path: number[] } | null {
  const { width: W, heightMap: h, forest, river } = w.map,
    n = h.length
  if (start < 0 || end < 0 || start >= n || end >= n || (!excavate && (h[start] <= 0 || h[end] <= 0)))
    return null
  if (start === end) return { path: [start], cost: 0 }
  let cache = pathCaches.get(w.map)
  if (!cache || cache.epoch > 4294967200) {
    cache = pathCache(w.map)
    pathCaches.set(w.map, cache)
  }
  const { prev, costs, closed, hops, continents, seen } = cache
  if (!sea && !excavate && continents[start] !== continents[end]) return null
  const q = new Heap(),
    epoch = ++cache.epoch,
    x = end % W,
    y = Math.floor(end / W)
  costs[start] = 0
  hops[start] = 0
  prev[start] = -1
  seen[start] = epoch
  q.offer(start, 0)
  while (q.size) {
    const i = q.pop()
    if (closed[i] === epoch) continue
    if (i === end) {
      const path: number[] = []
      for (let t = i; t >= 0; t = prev[t]!) path.push(t)
      return { path: path.reverse(), cost: fixed(((costs[i]! / 100) * 512) / W + (sea ? 8 : 0)) }
    }
    closed[i] = epoch
    for (let d = 0; d < 4; d++) {
      const j = neighbor(i, d, W, n)
      if (
        j < 0 ||
        closed[j] === epoch ||
        (!excavate && (sea ? (j !== end && h[j] > 0) || (j === end && i === start) : h[j] <= 0))
      )
        continue
      const move = excavate
        ? 1 + Math.max(0, h[j] - h[i]) * 100
        : sea
          ? 60
          : ((h[j] >= 1800 ? 6 : h[j] >= 800 ? 3 : forest[j] > 40 ? 2 : 1) + (river[j] ? 2 : 0)) *
            (road ? 65 : 100)
      const g = costs[i]! + move,
        k = hops[i]! + 1
      if (
        seen[j] === epoch &&
        (g > costs[j]! || (g === costs[j] && (k > hops[j]! || (k === hops[j] && i >= prev[j]!))))
      )
        continue
      seen[j] = epoch
      prev[j] = i
      costs[j] = g
      hops[j] = k
      const dx = Math.abs(x - (j % W)),
        dy = Math.abs(y - Math.floor(j / W))
      const hmin = (Math.min(dx, W - dx) + dy) * (excavate ? 1 : sea ? 60 : road ? 65 : 100)
      q.offer(j, (g + hmin) * (n + 1) + k)
    }
  }
  return null
}
export function pathfind(w: World, a: Settlement, b: Settlement, sea: boolean) {
  if (sea && (!a.port || !b.port)) return null
  return findPath(w, a.tile, b.tile, sea, Math.min(a.infra, b.infra) >= 0.15)
}

const months = [-1, -0.87, -0.5, 0, 0.5, 0.87, 1, 0.87, 0.5, 0, -0.5, -0.87]
function applyDisaster(
  w: World,
  r: Region,
  kind: string,
  strength: number,
  days: number,
  start: number,
  source: string,
) {
  const loss: Row = {},
    city = w.cities.find((c) => c.region === r.id && c.n > 0)
  if (kind === 'drought') {
    const amount = 0.65 * strength
    r.drought = Math.max(r.drought, amount)
    r.droughtUntil = Math.max(r.droughtUntil, start + days - 1)
  } else if (kind === 'flood') {
    const fraction = 0.1 * strength
    if (!r.floodUntil || r.floodUntil < start) r.floodStrength = 0
    const part = Math.max(0, (fraction - r.floodStrength) / (1 - r.floodStrength))
    r.floodUntil = Math.max(r.floodUntil || 0, start + 89)
    r.floodStrength = Math.max(r.floodStrength, fraction)
    for (const c of w.cities)
      if (c.region === r.id && c.n > 0) {
        for (const key of Object.keys(c.stock)) {
          const n = Math.floor(c.stock[key]! * part)
          if (n) {
            loss[key] = (loss[key] || 0) + n
            c.stock[key] = c.stock[key]! - n
          }
        }
        c.infra = fixed(Math.max(0, c.infra - 0.8 * part))
      }
    r.soilUntil = r.floodUntil + 90
    r.soil = Math.max(r.soil, 0.03 * strength)
  } else {
    if (r.fireUntil < start || !r.fireStrength) r.fireStrength = 0
    const part = Math.max(0, (strength * 0.15 - r.fireStrength) / (1 - r.fireStrength))
    loss.wood = Math.floor((r.resources.wood || 0) * part)
    r.resources.wood = (r.resources.wood || 0) - loss.wood
    r.fireStrength = Math.max(r.fireStrength, strength * 0.15)
    r.fireUntil = Math.max(r.fireUntil, start + 89)
  }
  r.changed = w.day
  if (city || r.polity || source === 'player')
    emit(w, kind, {
      region: r.id,
      city: city?.id || 0,
      polity: r.polity,
      name: city?.name || '第' + r.id + '区',
      source,
      strength,
      days,
      loss,
      tile: r.tile,
    })
}
export function disaster(w: World, c: Row) {
  const kind = c.kind === 'wildfire' ? 'fire' : c.kind
  if (
    !['fire', 'flood', 'drought'].includes(kind) ||
    !Number.isFinite(c.strength) ||
    c.strength < 0 ||
    c.strength > 1 ||
    !Array.isArray(c.regionIds) ||
    !c.regionIds.length
  )
    throw new Error('灾害类型、区域或强度错误')
  if (kind === 'drought' && (!Number.isInteger(c.days) || c.days < 1 || c.days > 3600000))
    throw new Error('干旱需要指定有效天数')
  for (const id of [...new Set<number>(c.regionIds)].sort((a, b) => a - b)) {
    const r = w.regions[id - 1]
    if (!r?.count) throw new Error('未知地区')
    applyDisaster(w, r, kind, c.strength, c.days || 90, w.day + 1, 'player')
  }
  if (kind === 'drought' || kind === 'flood') {
    const due = w.day + (kind === 'drought' ? c.days : 90) + 1
    w.weatherEndpoints = [
      ...new Set<number>([...(w.weatherEndpoints || []), due, ...(kind === 'flood' ? [due + 90] : [])]),
    ].sort((a, b) => a - b)
  }
  updateWeather(w, false)
}
export function expireDisasters(w: World) {
  if (!w.weatherEndpoints?.length || w.weatherEndpoints[0] > w.day) return
  w.weatherEndpoints = w.weatherEndpoints.filter((day: number) => day > w.day)
  updateWeather(w, false)
}
const watersheds = new WeakMap<Region[], Map<number, Region[]>>()
function seasonal(w: World) {
  const frequency = w.rules.disasters
  if (frequency <= 0) return
  let groups = watersheds.get(w.regions)
  if (!groups) {
    groups = new Map()
    for (const r of w.regions)
      if (r.count) {
        let group = groups.get(r.basin)
        if (!group) {
          group = []
          groups.set(r.basin, group)
        }
        group.push(r)
      }
    watersheds.set(w.regions, groups)
  }
  for (const [id, group] of groups) {
    const first = group[0]!,
      dry = clip(1 - first.W),
      wet = clip(first.rain / 2400)
    const risk = clip(0.5 + dry + wet * 0.85 + first.pollution * 0.25, 0.5, 2)
    if (
      rand32(w.seed, w.day, 'climate', id, 'disaster') >=
      Math.min(0.25, 0.003 * frequency * risk) * 4294967296
    )
      continue
    const value = rand32(w.seed, w.day, 'climate', id, 'type') / 4294967296
    const kind = value < 0.25 + 0.42 * dry ? 'drought' : value < 0.6 + 0.36 * wet ? 'flood' : 'fire'
    const days = kind === 'drought' ? 30 * (6 + (rand32(w.seed, w.day, 'climate', id, 'duration') % 19)) : 90
    for (const r of group) applyDisaster(w, r, kind, 1, days, w.day, 'nature')
  }
}
export function updateWeather(w: World, regrowth = false) {
  const month = Math.floor(Math.max(0, w.day - 1) / 30) % 12,
    season = 12 * months[month]!
  const dT = w.rules.meanTemp - w.config.meanTemp + w.warming
  const day = Math.max(1, w.day),
    rs = w.regions
  for (let i = 0; i < rs.length; i++) {
    const r = rs[i]!
    if (r.droughtUntil < day) r.drought = 0
    r.rainFactor = 1
    r.tempDelta = 0
  }
  for (const e of w.effects)
    if (e.op === 'weather') {
      for (const id of e.regionIds) {
        const r = rs[id - 1]
        if (r) {
          if (e.rainFactor != null) r.rainFactor = e.rainFactor
          if (e.tempDelta != null) r.tempDelta = e.tempDelta
        }
      }
    }
  let altered = false
  for (let i = 0; i < rs.length; i++) {
    const r = rs[i]!
    if (r.rainFactor !== 1 || r.drought) altered = true
    r.rain = fixed(r.baseRain * r.rainFactor * (1 - r.drought))
    r.temp = fixed(r.baseTemp + dT + season * r.lat + r.tempDelta)
    r.T = fixed(clip(1 - Math.abs(r.temp - 19) / 36))
    r.F = fixed(
      clip(
        (r.baseF + (day > r.soilUntil - 90 && day <= r.soilUntil ? r.soil : 0)) * (1 - 0.15 * r.pollution),
      ),
    )
  }
  for (let i = 0; i < rs.length; i++) {
    const r = rs[i]!
    let upstream = 1
    if (altered && r.river) {
      const list = w.map.upstream[i] as [number, number][]
      let all = 0,
        flow = 0
      for (let k = 0; k < list.length; k++) {
        const t = list[k]!,
          a = rs[t[0] - 1]!
        all += a.baseRain * t[1]
        flow += a.rain * t[1]
      }
      if (all) upstream = fixed(flow / all)
    }
    r.riverWeight = upstream
    const cover = r.woodMax ? 1 - (1 - (r.resources.wood || 0) / r.woodMax) * 0.1 : 1
    r.W = fixed(clip((r.rain / 1100 + (r.river ? 0.25 : 0)) * (r.river ? 0.34 + 0.66 * upstream : 1) * cover))
    if (regrowth && r.woodMax > r.resources.wood!) {
      const growth = (r.woodMax - r.resources.wood!) * 0.0035 * w.rules.renewal * r.W + (r.growthCarry || 0)
      r.resources.wood = r.resources.wood! + Math.floor(growth)
      r.growthCarry = fixed(growth - Math.floor(growth))
    }
  }
}
export function climate(w: World) {
  if ((w.day - 1) % 90 === 0) seasonal(w)
  updateWeather(w, true)
}
export function environment(w: World) {
  let pop = 0,
    weighted = 0
  const load = new Map<number, { n: number; fuel: number }>()
  for (const c of w.cities)
    if (c.n) {
      const obj = load.get(c.region) || { n: 0, fuel: 0 }
      obj.n += c.n
      obj.fuel += c.fuelUsed || 0
      load.set(c.region, obj)
    }
  for (const r of w.regions) {
    const l = load.get(r.id)
    const e = l ? clip(l.fuel / (24000 * l.n)) * (w.rules.emissions ?? 1) : 0
    r.pollution = fixed(clip(0.92 * r.pollution + 0.08 * e))
    if (l) {
      pop += l.n
      weighted += r.pollution * l.n
    }
  }
  w.warming = fixed(w.warming + 0.005 * ((pop ? (4 * weighted) / pop : 0) - w.warming))
  w.seaMM = fixed(w.seaMM + clip(2 * w.warming - 1, -2, 10))
  if (w.day % 3600 === 0 && Math.abs(w.seaMM) >= 1000) {
    const value = Math.trunc(w.seaMM / 1000)
    try {
      const out = editTerrain(w, { op: 'seaLevel', value, relocation: 'move' })
      w.seaMM = fixed(w.seaMM - value * 1000)
      emit(w, 'seaLevel', out)
    } catch (err) {
      w.seaWarning = { day: w.day, value, reason: String(err) }
      emit(w, 'seaWarning', w.seaWarning)
    }
  }
}

function stamp(w: World, runs: unknown) {
  const cells: number[] = [],
    { width: W, height: H } = w.map
  if (!Array.isArray(runs) || !runs.length || runs.length > W * H) throw new Error('笔刷范围有误')
  let last = -1
  for (const run of runs) {
    if (!Array.isArray(run) || run.length !== 2) throw new Error('笔刷格式有误')
    const [a, n] = run
    if (
      !Number.isSafeInteger(a) ||
      !Number.isSafeInteger(n) ||
      a <= last ||
      n < 1 ||
      a + n > W * H ||
      (a % W) + n > W
    )
      throw new Error('笔刷越界、重复或跨行')
    for (let i = 0; i < n; i++) cells.push(a + i)
    last = a + n - 1
  }
  return cells
}
function landCount(w: World) {
  const { heightMap: h, width: W } = w.map,
    seen = new Uint8Array(h.length),
    sizes: number[] = []
  for (let i = 0; i < h.length; i++) {
    if (h[i] <= 0 || seen[i]) continue
    const queue = [i]
    seen[i] = 1
    for (let p = 0; p < queue.length; p++)
      for (let k = 0; k < 4; k++) {
        const j = neighbor(queue[p]!, k, W, h.length)
        if (j >= 0 && !seen[j] && h[j] > 0) {
          seen[j] = 1
          queue.push(j)
        }
      }
    sizes.push(queue.length)
  }
  const main = sizes.filter((n) => n > h.length * 0.001).length
  w.map.landmasses = main
  w.map.islands = sizes.length - main
}
function safeSite(w: World, old: World, c: Settlement, reserved: Set<number>) {
  const m = w.map,
    src = c.tile
  const candidates = w.regions.filter(
    (r) => r.tile >= 0 && r.polity === c.polity && r.area > 0 && !reserved.has(r.id),
  )
  const capable = (r: Region) =>
    Math.floor(r.area * 180 * (0.2 + 0.8 * r.T) * (0.4 + 0.6 * r.W) * (0.6 + 0.4 * r.F)) >= c.n
  const possible = w.regions.filter(
    (r) => r.tile >= 0 && !r.polity && r.area > 0 && !reserved.has(r.id) && capable(r),
  )
  const sort = (a: Region, b: Region) =>
    distance(a.tile, src, m.width) - distance(b.tile, src, m.width) || a.id - b.id
  for (const list of [candidates.filter(capable), possible]) {
    let best = Infinity,
      dest: Region | undefined
    for (const r of list.sort(sort).slice(0, 64)) {
      if (
        r.polity !== c.polity &&
        r.neighbors.every((id) => w.regions[id - 1]?.polity !== c.polity) &&
        distance(r.tile, src, m.width) > m.width * 0.12
      )
        continue
      const path = findPath(old, src, r.tile)
      if (!path || path.cost >= best) continue
      best = path.cost
      dest = r
    }
    if (dest) return dest
  }
  throw new Error(c.name + ' 无可达且有充足容量的安全地带，需先安置 ' + c.n + ' 人。')
}
export function editTerrain(w: World, c: Row): Row {
  const tool = c.op === 'seaLevel' ? 'seaLevel' : c.tool,
    level = tool === 'seaLevel'
  const val = c.value ?? 1
  if (
    !Number.isFinite(val) ||
    !['lift', 'lower', 'land', 'sea', 'river', 'forest', 'fertility', 'ore', 'seaLevel'].includes(tool)
  )
    throw new Error('地形笔触不合法')
  if (level && (!Number.isInteger(val) || Math.abs(val) > 500)) throw new Error('海平面调整须在 ±500 米内')
  if (['lift', 'lower', 'land', 'sea'].includes(tool) && (!Number.isInteger(val) || val < 0 || val > 6000))
    throw new Error('地形高度只能调整 0 至 6000 米')
  if (['forest', 'fertility'].includes(tool) && (val < 0 || val > 1))
    throw new Error('覆盖率或肥力应在 0 至 1 内')
  if (
    tool === 'ore' &&
    (!metals.includes(c.good) || !Number.isSafeInteger(val) || val < 0 || val > 100000000)
  )
    throw new Error('矿种或矿量不合法')
  const selected = level ? [] : stamp(w, c.runs)
  const work: World = { ...w, map: structuredClone(w.map), ids: { ...w.ids } }
  const m = work.map,
    h = m.heightMap,
    before = m.land
  let excavation = 0,
    moved = 0,
    lost = 0
  if (level) {
    for (let i = 0; i < h.length; i++) h[i] = clip(h[i] - val, -6000, 6000)
    work.seaLevel = w.seaLevel + val
  } else if (tool === 'river') {
    if (selected.length < 2) throw new Error('开河至少需要两个格点')
    let a = selected[0]!,
      b = selected[selected.length - 1]!
    if (h[b] > h[a]) [a, b] = [b, a]
    if (h[a] <= 0) throw new Error('河源必须位于陆地')
    const result = findPath(w, a, b, false, false, true)
    if (!result) throw new Error('未找到可行的河道')
    const line = result.path
    // Attach to an existing lower outlet, with cycle detection at the junction.
    const covered = new Set(line)
    let t = m.flow[b]
    while (t >= 0 && h[t] > 0) {
      if (covered.has(t)) throw new Error('河道会回流，请另选较低的下游终点')
      line.push(t)
      covered.add(t)
      t = m.flow[t]
    }
    let cap = h[a]
    for (const i of line) {
      if (h[i] <= 0) break
      excavation += Math.max(0, h[i] - cap)
      h[i] = Math.min(h[i], cap)
      cap = Math.max(1, h[i] - 1)
    }
    m.riverLines = [line, ...(m.riverLines || [])]
  } else
    for (const i of selected) {
      if (tool === 'lift') h[i] = Math.min(6000, h[i] + val)
      if (tool === 'lower') h[i] = Math.max(-6000, h[i] - val)
      if (tool === 'land') h[i] = Math.max(1, h[i], val)
      if (tool === 'sea') h[i] = Math.min(-1, h[i], -val)
      if (['ore', 'forest', 'fertility'].includes(tool) && h[i] <= 0) throw new Error('该笔触仅适用于陆地')
      if (tool === 'forest' || tool === 'fertility') m[tool][i] = Math.round(val * 100)
    }
  const submerged = w.cities.filter((s) => s.n > 0 && h[s.tile] <= 0)
  if (submerged.length && c.relocation !== 'move')
    throw new Error(submerged[0]!.name + ' 有居民，请选择「迁往安全地带」或修改范围')
  regions(work, drainage(work, false), false)
  landCount(work)
  if (tool === 'ore') {
    for (const i of selected) {
      const r = work.regions[m.region[i] - 1]!
      const amount = (r.resources[c.good] || 0) + val * 1000
      if (!Number.isSafeInteger(amount)) throw new Error('矿量超过账本上限')
      r.resources[c.good] = amount
    }
  }
  if (tool === 'fertility') for (const i of selected) m.fertility[i] = Math.round(val * 100)
  for (const i of selected) if (m.region[i]) work.regions[m.region[i] - 1]!.changed = w.day
  const reserved = new Set(w.cities.filter((s) => s.n && h[s.tile] > 0).map((s) => m.region[s.tile]))
  const moves = new Map<Settlement, Region>(),
    changes: Row[] = []
  for (const city of submerged) {
    const r = safeSite(work, w, city, reserved)
    reserved.add(r.id)
    moves.set(city, r)
  }
  for (const city of w.cities) {
    if (!city.n) continue
    const r = moves.get(city),
      old = city.tile
    if (r) {
      city.tile = r.tile
      moved += city.n
      const loss = { infra: city.infra, housing: city.housing || 0, farm: city.farm || 0 }
      city.infra = 0
      city.housing = 0
      city.farm = 0
      city.port = false
      r.polity = city.polity
      changes.push({ id: city.id, name: city.name, before: old, after: city.tile, n: city.n, loss })
    }
    city.region = m.region[city.tile]
    const list = new Set<number>([city.region])
    for (const id of city.hinterland || []) {
      if (work.regions[id - 1]?.count) list.add(id)
      for (const [newId, prev] of Object.entries(m.fragments || {})) if (prev === id) list.add(Number(newId))
    }
    city.hinterland = [...list]
    city.port = city.port && isCoast(work, city.tile)
    if (!city.port) city.open = false
  }
  for (const army of w.wars)
    if (army.dead == null && h[army.position] <= 0) {
      const origin = w.cities[army.cityA - 1]
      if (origin) army.position = origin.tile
      army.path = []
      army.broken = true
    }
  for (const r of w.routes)
    if (
      r.path.some((i) => (r.sea ? h[i] > 0 && i !== r.path[0] && i !== r.path[r.path.length - 1] : h[i] <= 0))
    ) {
      lost++
      r.blocked = '地形已改变'
    }
  m.revision++
  w.map = m
  w.regions = work.regions
  w.ids = work.ids
  w.seaLevel = work.seaLevel
  updateWeather(w, false)
  return { before, after: m.land, moved, lost, excavation, changes }
}
