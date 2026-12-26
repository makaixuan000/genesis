import { clip, fixed, type World, type Region, type Row } from '../state'
import { neighbor, Heap, noise } from './grid'

export function drainage(w: World, first: boolean) {
  const m = w.map,
    { width: W, height: H, heightMap: h, flow, river, rain, baseTemp: temp, fertility, biome, forest } = m,
    n = W * H
  const coast = new Uint16Array(n).fill(65535),
    fifo = new Int32Array(n),
    visited = new Uint8Array(n)
  const humid = noise(w.seed, W, H, 'humid', 8),
    soil = noise(w.seed, W, H, 'loam', 16)
  let end = 0,
    total = 0,
    land = 0
  const queue = new Heap()
  flow.fill(-1)
  river.fill(0)
  for (let i = 0; i < n; i++) {
    const y = Math.floor(i / W),
      l = Math.abs((2 * y + 1) / H - 1)
    temp[i] = Math.round((28 - 46 * l * l - 0.006 * Math.max(0, h[i])) * 100)
    total += temp[i]
    if (h[i] <= 0) {
      visited[i] = 1
      coast[i] = 0
      for (let k = 0; k < 4; k++) {
        const j = neighbor(i, k, W, n)
        if (j >= 0 && h[j] > 0) {
          queue.offer(i, 0)
          fifo[end++] = i
          break
        }
      }
    } else land++
  }
  if (!end) throw new Error('请在世界上保留陆地与海洋以供排水。')
  for (let j = 0; j < end; j++) {
    const i = fifo[j]!
    for (let k = 0; k < 4; k++) {
      const s = neighbor(i, k, W, n)
      if (s >= 0 && coast[s] === 65535) {
        coast[s] = coast[i]! + 1
        fifo[end++] = s
      }
    }
  }
  const delta = 100 * w.config.meanTemp - total / n,
    extra = Math.round(n * (delta - Math.floor(delta)))
  for (let i = 0; i < n; i++) {
    temp[i] += Math.floor(delta) + (i < extra ? 1 : 0)
    const up = neighbor(i, 1, W, n)
    const lee = Math.max(0, h[up] - Math.max(0, h[i]))
    rain[i] = Math.round(
      clip(
        1380 + humid[i]! * 0.44 - (9 * coast[i]! * 512) / W - lee * 0.43 + Math.max(0, h[i]) * 0.08,
        0,
        4500,
      ),
    )
  }
  const order = new Int32Array(land),
    basin = new Int32Array(n),
    water = new Float64Array(n)
  let pos = 0
  for (const line of (m.riverLines || []) as number[][]) {
    for (let k = line.length - 1; k >= 0; k--) {
      const i = line[k]!
      if (i < 0 || i >= n || visited[i]) continue
      let j = line[k + 1]
      if (j == null) {
        for (let d = 0; d < 4; d++) {
          const q = neighbor(i, d, W, n)
          if (q >= 0 && h[q] <= 0) {
            j = q
            break
          }
        }
      }
      if (j == null || !visited[j]) continue
      visited[i] = 1
      flow[i] = j
      queue.offer(i, h[i])
      order[pos++] = i
      basin[i] = basin[j] || i + 1
      river[i] = 1
    }
  }
  while (queue.size) {
    const key = queue.keys[0]!,
      i = queue.pop()
    for (let d = 0; d < 4; d++) {
      const j = neighbor(i, d, W, n)
      if (j < 0 || visited[j]) continue
      visited[j] = 1
      queue.offer(j, Math.max(h[j], key))
      flow[j] = i
      order[pos++] = j
      basin[j] = basin[i] || j + 1
    }
  }
  const limit = Math.max(10, land * 0.0012) * 1100
  for (let j = pos - 1; j >= 0; j--) {
    const i = order[j]!
    const amount = water[i]! + rain[i]
    water[i] = amount
    if (flow[i] >= 0) water[flow[i]] = water[flow[i]]! + amount
    if (amount >= limit || river[i]) river[i] = Math.min(255, Math.round(1 + 10 * Math.sqrt(amount / limit)))
  }
  for (let i = 0; i < n; i++) {
    if (h[i] <= 0) {
      biome[i] = 0
      forest[i] = 0
      fertility[i] = 0
      continue
    }
    const t = temp[i] / 100,
      r = rain[i],
      a = h[i]
    let valley = river[i] > 0,
      slope = 0
    for (let d = 0; d < 4; d++) {
      const j = neighbor(i, d, W, n)
      if (j < 0) continue
      if (h[j] > 0) slope = Math.max(slope, Math.abs(h[j] - a))
      if (river[j]) valley = true
    }
    const f =
      0.45 * clip(r / 1450) +
      0.3 * Number(valley) +
      0.25 * clip(0.6 + soil[i]! / 4200) -
      0.4 * clip(slope / 1200)
    if (first || !fertility[i]) fertility[i] = Math.round(100 * clip(f))
    biome[i] =
      t < -13
        ? 1
        : a > 3150
          ? 2
          : r < 370
            ? 3
            : t < 2
              ? 4
              : r > 1850 && t >= 20
                ? 8
                : r > 1540 && valley && a < 200
                  ? 9
                  : r > 1140 && soil[i]! > -545
                    ? 7
                    : r > 860 && soil[i]! > 580
                      ? 6
                      : 5
    if (first)
      forest[i] =
        biome[i] === 7 || biome[i] === 8
          ? Math.round(clip(0.58 + soil[i]! / 4700, 0.22, 1) * 100)
          : biome[i] === 6
            ? 20
            : 0
  }
  m.land = land
  return { order, coast, water, basin }
}

type Hydro = ReturnType<typeof drainage>
/** Partition the surface with terrain-weighted growth. Split fragments after
 * an edit inherit the largest surviving component's old id. */
function partition(w: World, hydro: Hydro, first: boolean) {
  const m = w.map,
    { width: W, heightMap: h, region, river, forest } = m,
    n = h.length
  const queue = new Heap(),
    dist = new Int32Array(n).fill(2 ** 30),
    seen = new Uint8Array(n)
  let last = 0
  if (first) {
    const step = Math.max(4, Math.floor(4.4 * Math.sqrt(W / 256)))
    const seedNoise = noise(w.seed, W, m.height, 'district', 16, 3)
    for (let y = 0; y < m.height; y += step)
      for (let x = 0; x < W; x += step) {
        let best = -Infinity,
          tile = -1
        for (let j = 0; j < step && j + y < m.height; j++)
          for (let l = 0; l < step && l + x < W; l++) {
            const i = (j + y) * W + l + x
            if (h[i] <= 0) continue
            const score =
              seedNoise[i]! / 125 +
              step / 2 -
              Math.abs(j - step / 2) -
              Math.abs(l - step / 2) +
              m.fertility[i] / 16
            if (score > best) {
              best = score
              tile = i
            }
          }
        if (tile >= 0) {
          region[tile] = ++last
          dist[tile] = 0
          queue.offer(tile, 0)
        }
      }
  } else {
    const parts = new Map<number, number[][]>()
    last = w.regions.length
    for (let i = 0; i < n; i++) {
      if (h[i] <= 0) {
        region[i] = 0
        continue
      }
      const id = region[i]
      if (!id || seen[i]) continue
      const cells = [i]
      seen[i] = 1
      for (let p = 0; p < cells.length; p++)
        for (let k = 0; k < 4; k++) {
          const j = neighbor(cells[p]!, k, W, n)
          if (j >= 0 && !seen[j] && region[j] === id && h[j] > 0) {
            cells.push(j)
            seen[j] = 1
          }
        }
      if (!parts.has(id)) parts.set(id, [])
      parts.get(id)!.push(cells)
    }
    m.fragments = {}
    for (const [id, list] of parts) {
      list.sort((a, b) => b.length - a.length || a[0]! - b[0]!)
      for (let p = 0; p < list.length; p++) {
        const newId = p ? ++last : id
        if (p) m.fragments[newId] = id
        for (const i of list[p]!) {
          region[i] = newId
          dist[i] = 0
          for (let k = 0; k < 4; k++) {
            const j = neighbor(i, k, W, n)
            if (j >= 0 && h[j] > 0 && !region[j]) {
              queue.offer(i, 0)
              break
            }
          }
        }
      }
    }
    seen.fill(0)
  }
  let start = 0
  for (;;) {
    while (queue.size) {
      const i = queue.pop()
      if (seen[i]) continue
      seen[i] = 1
      for (let d = 0; d < 4; d++) {
        const j = neighbor(i, d, W, n)
        if (j < 0 || seen[j] || h[j] <= 0) continue
        const v =
          dist[i]! +
          10 +
          Math.floor(Math.abs(h[i] - h[j]) / 75) +
          (river[j] ? 5 : 0) +
          (forest[j] > 50 ? 1 : 0) +
          (hydro.basin[i] !== hydro.basin[j] ? 4 : 0)
        if (v < dist[j]!) {
          dist[j] = v
          region[j] = region[i]
          queue.offer(j, v)
        }
      }
    }
    while (start < n && (h[start] <= 0 || region[start])) start++
    if (start === n) break
    region[start] = ++last
    dist[start] = 0
    queue.offer(start, 0)
  }
  return last
}

export const metals = ['copper', 'ironOre', 'coal', 'oil']
export function regions(w: World, hydro: Hydro, first: boolean) {
  const { map: m, config } = w,
    { region, heightMap: h, width: W, height: H, river, biome, forest, baseTemp, rain, fertility } = m
  const n = W * H,
    A = 131072 / n
  const total = partition(w, hydro, first),
    old = w.regions
  const next: Region[] = Array.from({ length: total }, (_, index) => {
    const id = index + 1,
      prev = old[id - 1] || old[(m.fragments?.[id] || 0) - 1]
    return {
      id,
      polity: prev?.polity || 0,
      tile: -1,
      area: 0,
      F: 0,
      W: 0,
      T: 0,
      temp: 0,
      rain: 0,
      resources: { wood: 0, copper: 0, ironOre: 0, coal: 0, oil: 0 },
      neighbors: [],
      woodMax: 0,
      forest: 0,
      waters: false,
      hills: false,
      coast: false,
      river: false,
      count: 0,
      baseTemp: 0,
      baseRain: 0,
      baseF: 0,
      pollution: prev?.pollution || 0,
      occupier: prev?.occupier || 0,
      changed: prev?.changed || 0,
      basin: 0,
      out: 0,
      riverWeight: 0,
      drought: prev?.drought || 0,
      droughtUntil: prev?.droughtUntil || 0,
      fireUntil: prev?.fireUntil || 0,
      soilUntil: prev?.soilUntil || 0,
      soil: prev?.soil || 0,
      rainFactor: 1,
      tempDelta: 0,
      lat: 0,
    }
  })
  const score = new Int32Array(total).fill(-2147483647)
  const fields = first ? metals.map((key) => noise(w.seed, W, H, key, 16)) : null
  const outlet = new Float64Array(total)
  for (const i of hydro.order) {
    const id = region[i],
      r = next[id - 1]!
    r.count++
    r.baseTemp += baseTemp[i]
    r.baseRain += rain[i]
    r.baseF += fertility[i]
    r.lat += 2 * Math.floor(i / W) + 1 - H
    if (biome[i] > 2) r.area += A
    r.forest += (forest[i] * A) / 100
    if (hydro.coast[i] === 1) r.coast = r.waters = true
    if (river[i]) r.river = r.waters = true
    if (h[i] > 350) r.hills = true
    const rank =
      (biome[i] > 2 ? 1500 : 0) +
      fertility[i] * 8 +
      (river[i] ? 185 : 0) +
      (hydro.coast[i] === 1 ? 125 : 0) -
      Math.floor(Math.abs(baseTemp[i] - 1900) / 10)
    if (rank > score[id - 1]!) {
      r.tile = i
      score[id - 1] = rank
      r.basin = hydro.basin[i]
    }
    const q = m.flow[i]
    if (q >= 0 && region[q] !== id && hydro.water[i]! > outlet[id - 1]!) {
      outlet[id - 1] = hydro.water[i]!
      r.out = region[q]
    }
    for (let k = 0; k < 4; k++) {
      const j = neighbor(i, k, W, n)
      if (j >= 0 && region[j] && region[j] !== id && !r.neighbors.includes(region[j]))
        r.neighbors.push(region[j])
    }
    if (fields)
      for (let j = 0; j < 4; j++) {
        const v = fields[j]![i]! + (j < 2 ? clip(h[i] / 1550) : clip(1 - h[i] / 1200)) * 1270
        if (v > 2900)
          r.resources[metals[j]!] =
            r.resources[metals[j]!]! +
            Math.round(A * 1000 * config.resourceScale * (20000 + 1980000 * clip((v - 2900) / 1900)))
      }
  }
  // Strategic deposits can be missing on individual continents. If no ore
  // body anywhere crosses the cut-off, use the world's highest-grade cell
  // for this ore as the marginal outcrop, with the minimum reserve.
  if (fields)
    for (let j = 0; j < metals.length; j++) {
      const key = metals[j]!
      if (next.some((r) => (r.resources[key] || 0) > 0)) continue
      let best = -Infinity,
        site = -1
      for (const i of hydro.order) {
        const quality = fields[j]![i]! + (j < 2 ? clip(h[i] / 1550) : clip(1 - h[i] / 1200)) * 1270
        if (quality > best) {
          best = quality
          site = i
        }
      }
      if (site >= 0)
        next[region[site] - 1]!.resources[key] = Math.round(A * 1000 * config.resourceScale * 20000)
    }
  const counts: Record<number, number> = {}
  if (!first)
    for (const r of next) {
      const oldId = m.fragments?.[r.id] || r.id
      counts[oldId] = (counts[oldId] || 0) + r.count
    }
  for (const r of next) {
    const count = r.count
    if (!count) {
      r.polity = r.occupier = 0
      continue
    }
    r.neighbors.sort((a, b) => a - b)
    r.lat = fixed(-r.lat / (count * H))
    r.baseTemp = fixed(r.baseTemp / (100 * count))
    r.baseRain = fixed(r.baseRain / count)
    r.baseF = fixed(r.baseF / (100 * count))
    r.forest = fixed(r.forest)
    r.woodMax = Math.round(r.forest * 5000000 * config.resourceScale)
    const prev = old[(m.fragments?.[r.id] || r.id) - 1]
    r.resources.wood = r.woodMax
    if (prev) {
      const frac = count / Math.max(counts[prev.id]!, prev.count)
      r.resources.wood = Math.min(
        r.woodMax,
        Math.floor((prev.resources.wood || 0) * frac) +
          Math.max(0, r.woodMax - Math.round(prev.woodMax * frac)),
      )
      for (const key of metals) r.resources[key] = Math.floor((prev.resources[key] || 0) * frac)
    }
    r.F = r.baseF
    r.temp = r.baseTemp
    r.rain = r.baseRain
    r.T = fixed(clip(1 - Math.abs(r.temp - 19) / 36))
    r.W = fixed(clip(r.rain / 1100 + (r.river ? 0.25 : 0)))
  }
  w.regions = next
  w.ids.region = total
  // Condense the true cell drainage graph for interventions. A region may
  // feed multiple catchments. Edges carry the fraction of local rain reaching
  // each downstream district, even through a meandering reach.
  const byRegion: Array<Record<number, number>> = Array.from({ length: total }, () => ({}))
  for (const i of hydro.order) {
    const base = region[i],
      reached = new Set<number>()
    let j = m.flow[i]
    while (j >= 0 && region[j]) {
      const target = region[j]
      if (target !== base && !reached.has(target)) {
        const a = byRegion[target - 1]!
        a[base] = (a[base] || 0) + 1
        reached.add(target)
      }
      j = m.flow[j]
    }
  }
  m.upstream = byRegion.map((x) => Object.keys(x).map((id) => [Number(id), x[Number(id)]!]))
}
