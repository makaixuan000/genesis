import { clip, rand32, type World, type Row } from '../state'

/** Cylindrical, four-neighbor grid. The order is stable for every latitude. */
export function neighbor(i: number, d: number, w: number, n: number) {
  if (d === 0) return i >= w ? i - w : -1
  if (d === 1) return i % w === 0 ? i + w - 1 : i - 1
  if (d === 2) return i % w === w - 1 ? i - w + 1 : i + 1
  return i + w < n ? i + w : -1
}
export function distance(a: number, b: number, width: number) {
  const x = Math.abs((a % width) - (b % width)),
    y = Math.floor(a / width) - Math.floor(b / width)
  return Math.sqrt(Math.min(x, width - x) ** 2 + y * y)
}
export class Heap {
  keys: number[] = []
  nodes: number[] = []
  get size() {
    return this.keys.length
  }
  offer(id: number, key: number) {
    const { nodes, keys } = this
    let i = nodes.length
    while (i) {
      const j = (i - 1) >>> 1
      if (keys[j]! < key || (keys[j] === key && nodes[j]! <= id)) break
      keys[i] = keys[j]!
      nodes[i] = nodes[j]!
      i = j
    }
    keys[i] = key
    nodes[i] = id
  }
  pop() {
    const { nodes, keys } = this,
      result = nodes[0]!,
      id = nodes.pop()!,
      key = keys.pop()!
    if (keys.length === 0) return result
    let i = 0
    while (2 * i + 1 < keys.length) {
      let child = 2 * i + 1
      if (
        child + 1 < keys.length &&
        (keys[child + 1]! < keys[child]! ||
          (keys[child] === keys[child + 1] && nodes[child + 1]! < nodes[child]!))
      )
        child++
      if (key < keys[child]! || (key === keys[child] && id <= nodes[child]!)) break
      keys[i] = keys[child]!
      nodes[i] = nodes[child]!
      i = child
    }
    nodes[i] = id
    keys[i] = key
    return result
  }
}
/** Integer lattice values with periodic x and quantized, smooth interpolation. */
export function noise(seed: number, width: number, height: number, key: string, freq: number, octaves = 4) {
  const result = new Int16Array(width * height)
  for (let k = 0; k < octaves; k++) {
    const xsize = freq << k,
      ysize = xsize >> 1,
      weight = 1 << (octaves - k - 1)
    const lut = new Int16Array(xsize * (ysize + 1))
    for (let i = 0; i < lut.length; i++) lut[i] = (rand32(seed, 0, 'terrain', i, key, k) >>> 23) - 256
    const fx = new Int16Array(width)
    for (let x = 0; x < width; x++) {
      const x0 = ((x * xsize) % width) / width
      fx[x] = Math.round(x0 * x0 * (3 - 2 * x0) * 1024)
    }
    for (let y = 0, i = 0; y < height; y++) {
      const sy = (y * ysize) / height,
        gy = Math.floor(sy) * xsize,
        dy = fx[y]!
      for (let x = 0; x < width; x++, i++) {
        const gx = Math.floor((x * xsize) / width),
          j = gy + gx,
          j1 = gx + 1 === xsize ? gy : j + 1,
          dx = fx[x]!
        const u = lut[j]! * (1024 - dx) + lut[j1]! * dx
        const v = lut[j + xsize]! * (1024 - dx) + lut[j1 + xsize]! * dx
        result[i] = result[i]! + (((1024 - dy) * u + dy * v) >> 20) * weight
      }
    }
  }
  return result
}
export function cells(width: number, height: number) {
  const n = width * height
  return {
    width,
    height,
    heightMap: new Int16Array(n),
    region: new Uint32Array(n),
    biome: new Uint8Array(n),
    river: new Uint8Array(n),
    flow: new Int32Array(n).fill(-1),
    baseTemp: new Int16Array(n),
    rain: new Uint16Array(n),
    fertility: new Uint8Array(n),
    forest: new Uint8Array(n),
    revision: 1,
    landmasses: 0,
    islands: 0,
  }
}
function cores(seed: number, width: number, height: number, count: number, attempt: number) {
  const rnd = (key: string, i: number, k: number) =>
    rand32(seed, 0, 'terrain', i, key + attempt, k) / 4294967296
  const list: { x: number; y: number; ax: number; tilt: number }[] = []
  for (let i = 0; i < count; i++) {
    let score = -Infinity,
      chosen = { x: 0, y: 0, ax: 0, tilt: 0 }
    for (let j = 0; j < 40; j++) {
      const x = Math.floor(width * rnd('x', i, j)),
        y = Math.floor(height * (0.11 + 0.78 * rnd('y', i, j)))
      let s = 0.14 * Math.min(y, height - y) + 0.02 * height * rnd('c', i, j)
      if (i) s += Math.min(...list.map((c) => distance(c.x + c.y * width, y * width + x, width)))
      if (s > score) {
        score = s
        chosen = { x, y, ax: 0.76 + 0.54 * rnd('radius', i, 0), tilt: 0.6 * rnd('tilt', i, 0) - 0.3 }
      }
    }
    list.push(chosen)
  }
  return list
}
/** Connected multi-source superlevel growth with a one-cell trench. The usual
 * elevation ordering is preserved except where it would join the mainlands. */
export function relief(w: World) {
  const map = w.map,
    { width: W, height: H, heightMap: h } = map,
    n = W * H
  const seed = w.seed,
    { landmasses: count, ocean } = w.config
  const want = n - Math.round(n * ocean)
  const nx = noise(seed, W, H, 'west', 8),
    ny = noise(seed, W, H, 'south', 8),
    b = noise(seed, W, H, 'ridge', 16),
    c = noise(seed, W, H, 'shelf', 4)
  const potential = new Int32Array(n),
    ridge = new Int16Array(n)
  const river = w.preset === 'river',
    strait = w.preset === 'strait'
  for (let attempt = 0; attempt < 12; attempt++) {
    const centers = cores(seed, W, H, count, attempt)
    if (river) Object.assign(centers[0]!, { x: W / 2, y: H / 2, ax: 0.76, tilt: 0 })
    if (strait)
      for (let k = 0; k < 2; k++)
        Object.assign(centers[k]!, { x: Math.round(W * (0.3 + 0.4 * k)), y: H / 2, ax: 1, tilt: 0 })
    const radius = (H / Math.sqrt(count)) * 0.75
    const permitted = new Uint8Array(n).fill(1)
    for (let i = 0; i < n; i++) {
      const x = i % W,
        y = Math.floor(i / W)
      const xx = x + (nx[i]! * radius) / 14800,
        yy = y + (ny[i]! * radius) / 13500
      let d = 100,
        spine = 0
      for (const p of centers) {
        const dx = xx - p.x,
          a = (dx > W / 2 ? dx - W : dx < -W / 2 ? dx + W : dx) / radius
        const t = (yy - p.y) / radius
        const r = a * a * p.ax * p.ax + (t * t) / (p.ax * p.ax) + t * a * p.tilt
        if (r < d) {
          d = r
          spine = 1 - Math.abs(a * p.ax + p.tilt * t)
        }
      }
      const rs = clip((spine - 0.26) * 1.1 + c[i]! / 3800)
      const edge = 1 - clip(Math.min(y, H - y - 1) / (0.12 * H))
      const rough = nx[i]! * 0.059 + ny[i]! * 0.052 + b[i]! * 0.037 + c[i]! * 0.052
      ridge[i] = Math.round(1000 * rs * clip(1 - Math.abs(b[i]! + ny[i]! * 0.48) / 2150))
      potential[i] = Math.round(840 - 620 * d + rough - edge * 300)
      if (strait) {
        const row = y * W + 128
        const tide = ny[row]! / 490 + nx[row]! / 425 + b[row]! / 720
        const midway = 128 + tide
        const band = Math.abs(x - midway)
        const v = (y - H / 2) / (H * 0.47)
        const gulf = 8 + clip(0.43 + ny[row]! / 3650 + b[row]! / 5300) * 4
        const tideRipples = clip(2.6 - Math.abs(b[i]! / 920), 0.25, 1.5)
        const lee = clip(band - gulf, 0, 13)
        if (band < gulf || band > 118 || y < 2 || y >= H - 2) permitted[i] = 0
        potential[i] = Math.round(
          850 -
            11 * (band - 9) -
            320 * v * v +
            rough * 0.9 +
            Math.min(0, y - 16) * 19 +
            Math.min(0, H - y - 16) * 19,
        )
        if (band < 15 && Math.abs(v) < 0.8) potential[i] = potential[i]! + Math.round(70 * tideRipples)
        if (lee < 10) ridge[i] = Math.round((ridge[i]! * lee) / 10)
      }
      if (river) {
        const u = (x - 128) / 105,
          v = (y - 64) / 60
        potential[i] = Math.round(830 - 470 * (u * u + v * v) + rough - edge * 420)
        ridge[i] = Math.round(
          ridge[i]! * 0.3 + clip((Math.abs(u) - 0.12) * 1.6) * clip(1 - Math.abs(nx[i]!) / 2350) * 780,
        )
      }
    }
    const owner = new Uint8Array(n),
      queue = new Heap()
    for (let k = 0; k < count; k++) {
      const p = centers[k]!,
        t = p.x + p.y * W
      queue.offer(t, -99999)
      owner[t] = k + 1
    }
    let left = want,
      threshold = -Infinity
    const land = new Uint8Array(n)
    while (queue.size && left > 0) {
      const i = queue.pop(),
        a = owner[i]!
      land[i] = a
      left--
      threshold = potential[i]!
      for (let k = 0; k < 4; k++) {
        const j = neighbor(i, k, W, n)
        if (j < 0 || owner[j] || !permitted[j]) continue
        let ok = true
        for (let l = 0; l < 4; l++) {
          const t = neighbor(j, l, W, n)
          if (t >= 0 && owner[t] && owner[t] !== a) {
            ok = false
            break
          }
        }
        if (ok) {
          queue.offer(j, -potential[j]!)
          owner[j] = a
        } else permitted[j] = 0
      }
    }
    if (left > 0) continue
    for (let i = 0; i < n; i++) {
      const inland = clip((potential[i]! - threshold + 30) / 410),
        s = ridge[i]! / 1000
      h[i] = land[i]
        ? Math.max(1, Math.round(inland * (105 + 410 * inland + 4850 * s * s) + 27))
        : -Math.max(1, Math.round(25 + clip((threshold - potential[i]!) / 800) * 5975))
    }
    map.landmasses = count
    if (strait) {
      // Wind-scoured skerries leave two navigable fairways.
      const clusters = [
        [39, 1.4],
        [63, 1.6],
        [66, 0.65],
        [91, 2.25],
        [97, 1.1],
        [28, 0.8],
        [85, 0.8],
      ]
      for (const [cy = 64, rad = 1] of clusters) {
        const o = cy * W + 128
        const cx = 128 + ny[o]! / 490 + nx[o]! / 425 + b[o]! / 720 + (cy % 2 ? 2 : -2)
        for (let y = cy - 3; y <= cy + 3; y++)
          for (let x = Math.floor(cx) - 3; x <= cx + 3; x++) {
            const t = x + y * W
            if ((x - cx + 0.25 * (y - cy)) ** 2 + (y - cy) ** 2 * 0.68 < rad ** 2 && h[t] <= 0)
              h[t] = 48 + (Math.abs(b[t]!) % 100)
          }
      }
      map.islands = clusters.length
    }
    if (river) valley(map, ny)
    return
  }
  throw new Error('大陆与海洋无法同时容纳，请增加海洋占比或减少大陆数量。')
}

/** Carve a trunk and two tributaries. The last step connects to the actual coast. */
function valley(m: Row, ny: Int16Array) {
  const { width: W, height: H, heightMap: h } = m
  const ox = (x: number, y: number) => Math.round(ny[x + y * W]! / 508)
  const stem: number[] = []
  for (let y = 0; y < H; y++) stem.push(126 + ox(126, y) + Math.round((y - 54) * 0.18))
  const bed: number[] = []
  for (let y = 17; y < H - 1; y++) {
    const x = stem[y]!,
      i = x + y * W
    if (h[i] <= 0 && y > 80) break
    if (h[i] <= 0) continue
    for (let dx = -14; dx <= 14; dx++) {
      const cell = i + dx,
        weight = clip((14 - Math.abs(dx)) / 11)
      if (h[cell] > 0) h[cell] = Math.round((1 - weight) * h[cell] + weight * (H - y + 1 + Math.abs(dx) * 12))
    }
    bed.push(i)
    const next = stem[y + 1]!
    for (let j = x; j !== next;) {
      j += Math.sign(next - x)
      if (h[j + y * W] > 0) bed.push(j + y * W)
    }
  }
  if (bed.length) {
    let last = bed[bed.length - 1]!
    while (Math.floor(last / W) < H - 1 && h[last + W] > 0) {
      last += W
      bed.push(last)
    }
    if (Math.floor(last / W) === H - 1) {
      h[last] = -1
      bed.pop()
    }
  }
  const anchor = (y: number) => stem[y]! + y * W
  const force: number[][] = [bed]
  for (const side of [-1, 1]) {
    let x = side < 0 ? 91 : 161,
      y = side < 0 ? 27 : 30
    const y1 = side < 0 ? 55 : 60,
      x1 = stem[y1]!,
      branch = [x + y * W]
    let step = 0
    while (x !== x1 || y !== y1) {
      if (x !== x1 && (y === y1 || step % 2 === 0 || Math.abs(x - x1) > Math.abs(y - y1) + 3))
        x += Math.sign(x1 - x)
      else y++
      step++
      branch.push(x + y * W)
    }
    force.push(branch)
  }
  for (const line of force)
    for (let j = 0; j < line.length; j++) {
      const i = line[j]!
      if (h[i] > 0) h[i] = Math.max(1, Math.min(h[i], Math.floor(1 + (line.length - j) * 0.5)))
    }
  m.riverLines = force
  m.focusTile = anchor(94)
}
