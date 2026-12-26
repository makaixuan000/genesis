import type { Row } from '../sim/state'
import { clip } from '../sim/state'
export type Ctx = CanvasRenderingContext2D
export const parchment = '#e9dfbd',
  ink = '#183b3c'
export const serif = 'Songti SC,STSong,SimSun,"Noto Serif CJK SC",serif'
export const sans = 'PingFang SC,"Microsoft YaHei","Noto Sans CJK SC",sans-serif'
export const tint = [
  '#acc497',
  '#edcb86',
  '#d89472',
  '#91beba',
  '#baa8bc',
  '#c8ab7e',
  '#b4c977',
  '#d98977',
  '#70b3c1',
  '#dfa66e',
  '#99b287',
  '#c0b2db',
]
export const color = (n: number) => tint[(n - 1) % tint.length] || '#ada893'
export function jitter(q: number) {
  let n = Math.imul(q ^ 0x62a9d9ed, 0x21f0aaad)
  n = Math.imul(n ^ (n >>> 16), 0x735a2d97)
  return ((n ^ (n >>> 15)) >>> 0) / 4294967296
}
export const canvas = (width: number, height: number) => {
  const c = document.createElement('canvas')
  c.width = width
  c.height = height
  return c
}

/** Collect directed arcs along the visible side of adjacent cells.
 * Trace closed rings, including holes. A softened join keeps islands visible. */
function contour(keys: ArrayLike<number>, width: number, height: number, smooth = true) {
  const edges = new Map<number, Map<number, number>>(),
    stride = width + 1
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!,
      x = i % width,
      y = Math.floor(i / width)
    if (!key) continue
    const a = i + y
    let arcs = edges.get(key)
    if (!arcs) {
      arcs = new Map()
      edges.set(key, arcs)
    }
    if (!y || keys[i - width] !== key) arcs.set(a * 4, a + 1)
    if (x === width - 1 || keys[i + 1] !== key) arcs.set((a + 1) * 4 + 1, a + 1 + stride)
    if (y === height - 1 || keys[i + width] !== key) arcs.set((a + 1 + stride) * 4 + 2, a + stride)
    if (!x || keys[i - 1] !== key) arcs.set((a + stride) * 4 + 3, a)
  }
  const out = new Map<number, Path2D>()
  for (const [id, arcs] of edges) {
    const path = new Path2D()
    for (const [start] of arcs) {
      const pt = (n: number) => {
        const x = n % stride,
          y = Math.floor(n / stride)
        if (!x || !y || x === width || y === height) return [x, y] as const
        const j = jitter(n),
          k = jitter(n + 508351)
        return [x + 0.67 * (j - 0.5), y + 0.67 * (k - 0.5)] as const
      }
      let p = start
      const [x0, y0] = pt(Math.floor(start / 4)),
        [x1, y1] = pt(arcs.get(start)!)
      path.moveTo((x0 + x1) * 0.5, (y0 + y1) * 0.5)
      do {
        const to = arcs.get(p)
        if (to == null) break
        arcs.delete(p)
        const [x, y] = pt(to)
        let next = to * 4 + ((p + 1) % 4)
        if (next !== start && !arcs.has(next)) next = to * 4 + (p % 4)
        if (next !== start && !arcs.has(next)) next = to * 4 + ((p + 3) % 4)
        const n2 = arcs.get(next)
        const [x2, y2] = n2 == null ? [x1, y1] : pt(n2)
        if (!smooth || x === 0 || y === 0 || x === width || y === height) path.lineTo(x, y)
        path.quadraticCurveTo(x, y, (x + x2) / 2, (y + y2) / 2)
        p = next
      } while (p !== start)
      path.closePath()
    }
    out.set(id, path)
  }
  return out
}
export const borderPath = (m: Row, polities: number[]) =>
  contour(
    m.region.map((id: number) => polities[id] || 0),
    m.width,
    m.height,
  )
export function line(m: Row, points: number[], raw = false) {
  const p = new Path2D(),
    W = m.width
  let last = -1
  for (let k = 0; k < points.length; k++) {
    const t = points[k]!,
      next = points[k + 1] ?? t
    const x = (t % W) + 0.5,
      y = Math.floor(t / W) + 0.5,
      j = (next % W) + 0.5,
      l = Math.floor(next / W) + 0.5
    if (k === 0 || Math.abs(x - last) > W / 2) p.moveTo(x, y)
    else if (raw || Math.abs(j - x) > W / 2 || next === t) p.lineTo(x, y)
    else p.quadraticCurveTo(x, y, (j + x) * 0.5, (l + y) * 0.5)
    last = x
  }
  return p
}
/** Smooth a four-way drainage trace without changing any confluences. */
function waterline(m: Row, tiles: number[]) {
  const W = m.width,
    p = new Path2D(),
    end = tiles.length - 1
  const pts: number[][] = []
  for (let j = 0; j <= end; j++) {
    const t = tiles[j]!
    if (!j || j === end) {
      pts.push([(t % W) + 0.5, Math.floor(t / W) + 0.5])
      continue
    }
    if (j % 3 === 1 && j + 1 !== end) continue
    const x = t % W,
      y = Math.floor(t / W)
    let ax = 0,
      ay = 0,
      total = 0
    for (let k = -3; k <= 3; k++) {
      const a = tiles[j + k]
      if (a == null || Math.abs((a % W) - x) > W / 2) continue
      const w = 4 - Math.abs(k)
      ax += (a % W) * w
      ay += Math.floor(a / W) * w
      total += w
    }
    const a = (jitter(t) - 0.5) * 0.72,
      b = (jitter(t + 153) - 0.5) * 0.72
    pts.push([(ax / total) * 0.82 + x * 0.18 + 0.5 + a, (ay / total) * 0.82 + y * 0.18 + 0.5 + b])
  }
  for (let i = 0; i < pts.length; i++) {
    const [x = 0, y = 0] = pts[i]!,
      prev = pts[i - 1],
      next = pts[i + 1]
    if (!prev || Math.abs(x - prev[0]!) > W / 2) p.moveTo(x, y)
    else if (!next || Math.abs(x - next[0]!) > W / 2) p.lineTo(x, y)
    else p.quadraticCurveTo(x, y, (x + next[0]!) / 2, (y + next[1]!) / 2)
  }
  return p
}
/** Stream order controls pen width, with one river drawn per reach. */
function channels(m: Row) {
  const { river, flow } = m,
    n = river.length,
    seen = new Uint8Array(n),
    paths = Array.from({ length: 5 }, () => new Path2D())
  const pen = (i: number) =>
    river[i] < 13 ? 0 : river[i] < 19 ? 1 : river[i] < 36 ? 2 : river[i] < 70 ? 3 : 4
  for (let i = 0; i < n; i++) {
    if (!river[i]) continue
    const q = flow[i]
    if (q >= 0 && river[q]) seen[q] = 1
  }
  const ready = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    if (!river[i] || seen[i]) continue
    let j = i
    while (j >= 0 && river[j] && !ready[j]) {
      const width = pen(j)
      let reach: number[] = []
      while (j >= 0 && river[j] && !ready[j] && pen(j) === width) {
        ready[j] = 1
        reach.push(j)
        j = flow[j]
      }
      if (j >= 0) reach.push(j)
      paths[width]!.addPath(waterline(m, reach))
    }
  }
  return paths
}
function relief(m: Row) {
  const { width: W, height: H, heightMap: h, forest, fertility, biome } = m
  const c = canvas(W, H),
    g = c.getContext('2d')!,
    image = g.createImageData(W, H),
    pixels = image.data
  for (let i = 0; i < h.length; i++) {
    const z = h[i]
    let red = 226,
      green = 213,
      blue = 172
    if (z > 0) {
      const slope = clip(
        (Math.max(0, h[i + 1] || 0) -
          Math.max(0, h[i - 1] || 0) +
          Math.max(0, h[i + W] || 0) -
          Math.max(0, h[i - W] || 0)) /
          700,
        -1,
        1,
      )
      const sun = slope * 13 + (jitter(i) - 0.5) * 9
      const woods = forest[i] / 100
      const mount = clip((z - 450) / 1800),
        marsh = clip((fertility[i] - 40) / 50)
      red = 239 - woods * 28 - marsh * 14 - mount * 28 + sun
      green = 225 - woods * 11 - marsh * 1 - mount * 42 + sun
      blue = 184 - woods * 16 - marsh * 8 - mount * 48 + sun
      if (biome[i] === 3) {
        green -= 10
        blue -= 11
      }
      if (biome[i] === 1 || biome[i] === 2) {
        red = 227 + sun
        green = 221 + sun
        blue = 202 + sun
      }
    }
    pixels[i * 4] = red
    pixels[i * 4 + 1] = green
    pixels[i * 4 + 2] = blue
    pixels[i * 4 + 3] = 255
  }
  g.putImageData(image, 0, 0)
  // A lightweight world in the exposed margins of a moving camera.
  // Keep the hill shading while removing the unpainted land-colour sea.
  const plan = canvas(W, H),
    ctx = plan.getContext('2d')!
  for (let i = 0; i < h.length; i++)
    if (h[i] <= 0) {
      const coastal = h[i] > -200
      pixels[i * 4] = coastal ? 66 : 34
      pixels[i * 4 + 1] = coastal ? 128 : 88
      pixels[i * 4 + 2] = coastal ? 128 : 96
    }
  ctx.putImageData(image, 0, 0)
  return { texture: c, overview: plan.toDataURL() }
}
function paper() {
  const c = canvas(324, 319),
    g = c.getContext('2d')!,
    im = g.createImageData(c.width, c.height)
  for (let i = 0; i < c.width * c.height; i++) {
    const value = jitter(i)
    const tone = value > 0.54 ? 255 : 28
    im.data.set([tone, tone, tone, Math.abs(value - 0.5) * 26], i * 4)
  }
  g.putImageData(im, 0, 0)
  g.lineCap = 'round'
  for (let j = 0; j < 1200; j++) {
    const x = jitter(j) * 324,
      y = jitter(j + 2345) * 319
    g.strokeStyle = j % 4 ? '#140f0524' : '#fffff33c'
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(x + jitter(j + 234) * 1.55, y + (jitter(j + 657) - 0.5) * 2)
    g.stroke()
  }
  return c
}
function swell() {
  const c = canvas(224, 178),
    g = c.getContext('2d')!
  g.lineCap = 'round'
  for (let i = 0; i < 32; i++) {
    const x = jitter(i) * 208 + 6,
      y = jitter(i * 71) * 166 + 6
    g.strokeStyle = i % 4 ? '#d7efe834' : '#0c383b72'
    const width = 1.4 + 3 * jitter(i * 52)
    g.beginPath()
    g.moveTo(x, y)
    for (let j = 0; j < 1 + (i % 3); j++)
      g.quadraticCurveTo(x + (j + 0.5) * width * 2, y - 2, x + (j + 1) * width * 2, y)
    g.stroke()
  }
  return c
}
export function prepare(m: Row) {
  const coast =
    contour(
      m.heightMap.map((x: number) => Number(x > 0)),
      m.width,
      m.height,
    ).get(1) || new Path2D()
  const levels = [650, 1300, 2050, 2900].map(
    (a) =>
      contour(
        m.heightMap.map((x: number) => Number(x >= a)),
        m.width,
        m.height,
      ).get(1) || new Path2D(),
  )
  const districts = contour(m.region, m.width, m.height, false)
  return { coast, levels, districts, ...relief(m), rivers: channels(m), paper: paper(), swell: swell() }
}
export type Ink = ReturnType<typeof prepare>
export function backdrop(g: Ctx, m: Row, mark: Ink, step: number, detail: boolean) {
  const { width: W, height: H } = m,
    { coast } = mark
  const band = clip(0.55 + 11 / step, 0.68, 2.6),
    scale = 1 / step
  g.lineJoin = 'round'
  g.lineCap = 'round'
  for (const [width, tone] of [
    [7.2, '#327074'],
    [4.1, '#478584'],
    [2, '#6ca6a0'],
    [0.8, '#a6c7ae'],
  ] as const) {
    g.strokeStyle = tone
    g.lineWidth = width * band
    g.stroke(coast)
  }
  g.save()
  g.clip(coast)
  g.imageSmoothingEnabled = true
  g.imageSmoothingQuality = 'medium'
  g.drawImage(mark.texture, 0, 0, W, H)
  if (detail) {
    g.lineWidth = 0.75 * scale
    g.strokeStyle = '#886b4459'
    for (const level of mark.levels) g.stroke(level)
  }
  g.restore()
  g.strokeStyle = '#284744'
  g.lineWidth = clip(step * 0.12, 1.3, 3) * scale
  g.stroke(coast)
  g.save()
  g.clip(coast)
  g.strokeStyle = '#ffedbf'
  g.lineWidth = clip(step * 0.14, 1, 2.3) * scale
  g.stroke(coast)
  g.restore()
}
export function waters(
  g: Ctx,
  width: number,
  height: number,
  mark: Ink,
  left: number,
  top: number,
  step: number,
) {
  const wash = g.createLinearGradient(0, 0, width * 0.35, height)
  wash.addColorStop(0, '#1e5058')
  wash.addColorStop(0.52, '#255f65')
  wash.addColorStop(1, '#1c4c56')
  g.fillStyle = wash
  g.fillRect(0, 0, width, height)
  const grid = 2 ** Math.round(Math.log2(118 / step)) * step
  g.strokeStyle = '#d1e0c827'
  g.lineWidth = 1
  g.setLineDash([3, 4])
  g.beginPath()
  for (let x = left % grid; x < width; x += grid) {
    g.moveTo(x, 0)
    g.lineTo(x, height)
  }
  for (let y = top % grid; y < height; y += grid) {
    g.moveTo(0, y)
    g.lineTo(width, y)
  }
  g.stroke()
  g.setLineDash([])
  g.save()
  g.translate(left % mark.swell.width, top % mark.swell.height)
  g.fillStyle = g.createPattern(mark.swell, 'repeat')!
  g.fillRect(-250, -220, width + 500, height + 440)
  g.restore()
}
export function riverInk(g: Ctx, mark: Ink, step: number, level: number, opacity = 1) {
  const pen = clip(Math.sqrt(step / 6), 0.48, 2.8) / step
  g.save()
  g.globalAlpha = opacity
  for (let pass = 0; pass < 2; pass++) {
    for (let i = level < 2 ? 2 : level < 6 ? 1 : 0; i < mark.rivers.length; i++) {
      g.strokeStyle = pass ? '#367988' : '#fff4c9'
      g.lineWidth = (0.52 + (i + 0.1) ** 1.75 * 0.34 + (pass ? 0 : 1.65)) * pen
      g.stroke(mark.rivers[i]!)
    }
  }
  g.restore()
}
const peakInk = new Path2D('M-16 7 Q-10 2-5-6L-3-4 2-15 14 7 9 6 5 8 1 7-2 8-8 6Z')
const snow = new Path2D('M-3-4 2-15 8-4 4-6 3-4 1-7 0-5 -1-7Z M-8 0-5-6 -2-2 -4-3 -5-1 -6-2Z')
const ridgeShade = new Path2D('M2-15 14 7 10 6 8 7 6 5 2-4 4-3Z M-5-6 -2 0-4 5-4 0Z M-11 3 -5-6 -9 3 -14 6Z')
const hatch = new Path2D(
  'M9 5 6-2 M11 6 9 1 M-2 3 1-6 M-1 6 2 2 M-10 4-6-.6 M-17 9 -8 8 M-4 10 4 9 M7 8 17 9',
)
const fir = new Path2D('M0 -9-3 -3-1 -4-4 1-2 0-5 4 0 3 4 4 2 0 4 1 1-4 3-3Z')
const firShadow = new Path2D('M0-8 2-4 .5-5 3 0 1-1 4 4 0 3Z')
function peak(g: Ctx, x: number, y: number, s: number, flip: boolean, high: boolean) {
  g.save()
  g.translate(x, y)
  g.scale(flip ? -s : s, s)
  g.fillStyle = high ? '#d1bd96' : '#d6bb86'
  g.strokeStyle = '#645434'
  g.lineWidth = 0.9
  g.fill(peakInk)
  g.stroke(peakInk)
  g.fillStyle = '#796946'
  g.fill(ridgeShade)
  if (high) {
    g.fillStyle = '#fff2cd'
    g.fill(snow)
  }
  g.strokeStyle = '#716242'
  g.lineWidth = 0.6
  g.stroke(hatch)
  g.restore()
}
function tree(g: Ctx, x: number, y: number, s: number, round: boolean) {
  g.save()
  g.translate(x, y)
  g.scale(s, s)
  g.lineWidth = 1
  g.strokeStyle = '#3f553f'
  g.beginPath()
  g.moveTo(0, 1)
  g.lineTo(0, 7)
  g.stroke()
  if (round) {
    g.beginPath()
    g.ellipse(0.25, -1.2, 4, 5, 0, 0, Math.PI * 2)
    g.fillStyle = '#899460'
    g.fill()
    g.stroke()
    g.fillStyle = '#4e6748'
    g.beginPath()
    g.ellipse(1.8, -1, 1.7, 3.8, 0.18, 0, Math.PI * 2)
    g.fill()
  } else {
    g.fillStyle = '#7d8f63'
    g.fill(fir)
    g.lineWidth = 0.83
    g.stroke(fir)
    g.fillStyle = '#445c43'
    g.fill(firShadow)
  }
  g.strokeStyle = '#55473674'
  g.beginPath()
  g.moveTo(-1, 7)
  g.lineTo(6, 6)
  g.stroke()
  g.restore()
}
export function landscape(
  g: Ctx,
  m: Row,
  step: number,
  l: number,
  t: number,
  r: number,
  b: number,
  low: boolean,
) {
  const { heightMap: h, width: W, forest, river, biome } = m
  const scale = clip(Math.sqrt(step / 14), 0.38, 1.5)
  const span = Math.max(1, Math.round(((low ? 32 : 23) * scale) / step))
  g.save()
  g.lineCap = 'round'
  g.lineJoin = 'round'
  for (let y = Math.max(0, Math.floor(t / span) * span); y < Math.min(m.height, b); y += span)
    for (let x = Math.max(0, Math.floor(l / span) * span); x < Math.min(m.width, r); x += span) {
      const i = x + y * W,
        height = h[i],
        j = jitter(i * 3),
        k = jitter(i * 3 + 1)
      if (height <= 0 || river[i]) continue
      const xx = (x + 0.2 + 0.8 * k * span) * step,
        yy = (y + 0.22 + 0.83 * j * span) * step
      if (height > 790 && j < clip((height - 750) / 2060, 0.03, 0.45)) {
        const s = scale * (0.63 + 0.4 * k + 0.32 * clip(height / 1800))
        if (!low && k < 0.45) peak(g, xx - 9 * s, yy - 3 * s, s * 0.66, j > 0.4, height > 2000)
        peak(g, xx, yy, s, k > 0.82, height > 1420)
      } else if (forest[i] > 20 && j < 0.39) {
        const s = scale * (0.62 + 0.5 * k)
        if (!low && k < 0.86) tree(g, xx - 5 * s, yy - 3 * s, s * 0.82, biome[i] === 8)
        if (!low && k < 0.32) tree(g, xx + 5 * s, yy - 6 * s, s * 0.74, biome[i] === 8)
        tree(g, xx, yy, s, biome[i] === 8)
      } else if (!low && j < 0.04 && biome[i] !== 1 && biome[i] !== 2) {
        g.save()
        g.translate(xx, yy)
        g.scale(scale, scale)
        g.strokeStyle = '#84673488'
        g.lineWidth = 0.88
        g.beginPath()
        g.moveTo(-3, -2)
        g.lineTo(0, 1)
        g.lineTo(0, -3)
        g.moveTo(1, 1)
        g.lineTo(4, -1)
        g.stroke()
        g.restore()
      }
    }
  g.restore()
}
