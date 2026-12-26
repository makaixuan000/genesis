import { clip, type Row, type World, type Settlement } from '../sim/state'
import {
  line,
  landscape,
  riverInk,
  prepare,
  backdrop,
  waters,
  ink,
  sans,
  serif,
  color,
  canvas,
  type Ink,
  type Ctx,
} from './ink'
import { districts, filter, type Props, type Camera, type Boundary } from './layers'

export const span = (a: number, t: number) => ((a % t) + t) % t
const root2 = Math.sqrt(2)
const circle = (g: Ctx, x: number, y: number, r: number, fill: string, stroke: string, width: number) => {
  g.beginPath()
  g.arc(x, y, r, 0, Math.PI * 2)
  if (fill) {
    g.fillStyle = fill
    g.fill()
  }
  if (stroke) {
    g.lineWidth = width
    g.strokeStyle = stroke
    g.stroke()
  }
}
function star(g: Ctx, x: number, y: number, r: number, inside: string) {
  g.beginPath()
  for (let j = 0; j < 10; j++) {
    const q = r * (j % 2 ? 0.44 : 1),
      a = Math.PI * (0.2 * j - 0.5)
    g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q)
  }
  g.closePath()
  g.fillStyle = inside
  g.fill()
}
function ship(g: Ctx, x: number, y: number, s: number, flip = false) {
  g.save()
  g.translate(x, y)
  g.scale(flip ? -s : s, s)
  g.lineJoin = 'round'
  g.lineCap = 'round'
  const p = (d: string, fill: string, line = ink, l = 1) => {
    const path = new Path2D(d)
    if (fill) {
      g.fillStyle = fill
      g.fill(path)
    }
    g.strokeStyle = line
    g.lineWidth = l
    g.stroke(path)
  }
  p('M-29 9Q0 12 27 8M-16 13 L4 13M7 13H19 M-8 16 H7', '', '#d8e7c2af', 0.9)
  p('M-22 0 L-12 3 4 3 22 0 16 7Q2 11-18 8Z', '#805931', '#122e31', 1.3)
  p('M-20 3Q2 8 19 3 M-17 6L4 8', '', '#f1cf8a', 0.8)
  p('M-4 3L-4-33M10 3L10-22M-14 2V-17 M-14-14-4-30 11-19 24-3 M-25-4-15 3', '', '#112b2f', 1.4)
  p('M-4-33 Q-15-39 -21-31L-16-32-18-29Q-10-33-4-29Z', '#c6754f')
  p('M-12-26Q-16-21-13-16L4-15Q1-20 6-25Z', '#f9e5af')
  p('M-15-14Q-18-9-15 0L6 0Q2-8 7-13Z', '#efd396')
  p('M9-18Q7-11 8-2L21-4Z M-16-14L-25-2 -17-1Z', '#f4e1ae')
  p('M-8-23Q-10-20-9-18 M-6-13 Q-10-7-8-2M-4-11-5-4 M13-10L17-6 M-10-12Q-13-7-12-3', '', '#ab814d', 0.7)
  g.restore()
}
function gulls(g: Ctx, x: number, y: number, s: number) {
  g.save()
  g.translate(x, y)
  g.scale(s, s)
  g.strokeStyle = '#e5e5bd'
  g.lineWidth = 1.2
  g.lineCap = 'round'
  for (const [a = 0, b = 0, k = 1] of [
    [0, 0, 1],
    [10, 9, 0.75],
    [18, -5, 0.5],
  ]) {
    g.beginPath()
    g.moveTo(a - 6 * k, b - 2 * k)
    g.quadraticCurveTo(a - 2 * k, b - 3 * k, a, b + 1 * k)
    g.quadraticCurveTo(a + 3 * k, b - 4 * k, a + 6 * k, b - 4 * k)
    g.stroke()
  }
  g.restore()
}
function label(g: Ctx, text: string, x: number, y: number, size: number, group = false) {
  g.font = (group ? '600 ' : '600 ') + size + 'px ' + (group ? serif : sans)
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.lineJoin = 'round'
  g.lineWidth = group ? 3 : 3.5
  g.strokeStyle = group ? '#efe3bfc7' : '#f9e7bf'
  g.strokeText(text, x, y)
  g.fillStyle = group ? '#604a32' : ink
  g.fillText(text, x, y)
}
function fort(g: Ctx, x: number, y: number, s: number, tone: string, camp: boolean) {
  g.save()
  g.translate(x, y)
  g.scale(s, s)
  g.lineJoin = 'round'
  g.lineCap = 'round'
  function path(d: string, fill: string, line = ink, width = 1.2) {
    const p = new Path2D(d)
    if (fill) {
      g.fillStyle = fill
      g.fill(p)
    }
    if (line) {
      g.strokeStyle = line
      g.lineWidth = width
      g.stroke(p)
    }
  }
  g.fillStyle = '#59472655'
  g.beginPath()
  g.ellipse(2, 4, 17, 4, 0, 0, Math.PI * 2)
  g.fill()
  if (camp) {
    path('M-16 3L-9-8-2 2Z M1 2L8-7 16 3Z', '#f4dda2', '#684f36')
    path('M-9 4 L0-12 10 4Z', '#ead3a0', '#594125')
    path('M-3 4 L0-3 4 4Z', '#5a3922', '#5a3922')
    path('M-2-15L2-9M2-15L-2-9 M-10 8L-4 7 M-11 6L-4 9', '', '#62472d')
    path('M-8 6 Q-12 3-8-3 Q-9 1-5 2 Q-3 8-8 6Z', '#f28d33', '#9d4b24')
    path('M-7 6L-8 1-6 5Z', '#fbdf7e', '')
  } else {
    path('M-14 3V-8H-7V-4H7V-8H14V3L6 5H-6Z', '#e9d8a9')
    path('M-5 0V-14H5V0M-15-8L-10-14-6-8ZM6-8L10-14 15-8Z', '#eee0b9')
    path('M-8-13L0-20 8-13Z M-16-8L-10-14-5-8Z M5-8L10-14 16-8Z', '#bb6143')
    path('M0-20V-29 M-11-5 V-3 M11-5 V-3 M0-9V-6', '')
    path('M0-28L11-25 0-23Z', tone)
    path('M-4 5V1Q0-6 4 1V5Z', ink)
  }
  g.restore()
}
type Box = { x: number; y: number; w: number; h: number }
type Hit = { x: number; y: number; id: number; tile: number; r: number; event?: number; box?: Box }
const box = (x: number, y: number, w: number, h: number): Box => ({ x: x - w / 2, y: y - h / 2, w, h })
const overlap = (a: Box, b: Box) =>
  a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y
export function viewport(width: number, height: number, m: Row, cam: Camera) {
  const fit = Math.min(width / m.width, height / m.height)
  const step = fit * cam.z,
    left = width / 2 - cam.x * step,
    top = height / 2 - cam.y * step
  return { step, left, top, fit, width, height }
}
export function clampCamera(c: Camera, m: Row, width: number, height: number): Camera {
  const base = Math.min(width / m.width, height / m.height)
  const z = clip(c.z, 1, Math.max(20, 35 / base)),
    half = height / (base * z * 2)
  return {
    x: span(c.x, m.width),
    y: half >= m.height / 2 ? m.height / 2 : clip(c.y, half, m.height - half),
    z,
  }
}
export function initial(props: Props, width: number, height: number): Camera {
  const { w, preview, compact, focus } = props,
    { map: m, preset } = w
  const fit = Math.min(width / m.width, height / m.height)
  const home = preview && !compact
  if (home) {
    const scale = Math.min(height / 77, width / 56)
    return { x: 129 - (width * (width < 700 ? 0.05 : 0.167)) / scale, y: 65, z: scale / fit }
  }
  const river = preset === 'river',
    strait = preset === 'strait'
  const zoom = focus?.zoom || (compact ? 1 : river || strait ? Math.min(width / 76, height / 87) / fit : 1)
  const tile = focus?.tile
  const x = tile != null ? (tile % m.width) + 0.5 : strait ? 129 : m.width / 2
  const y =
    tile != null ? Math.floor(tile / m.width) + 0.5 : strait ? 66 : river && !compact ? 70 : m.height / 2
  return clampCamera(props.camera || { x, y, z: zoom }, m, width, height)
}

function fairway(w: World, tiles: number[]) {
  const m = w.map,
    W = m.width,
    Q = tiles.length - 1
  if (Q < 7 || tiles.some((t, i) => i > 0 && Math.abs((t % W) - (tiles[i - 1]! % W)) > 1)) return tiles
  const out = [tiles[0]!]
  let at = 0
  while (at < Q) {
    let k = Q
    for (; k > at + 1; k--) {
      const a = tiles[at]!,
        b = tiles[k]!,
        x = (a % W) + 0.5,
        y = Math.floor(a / W) + 0.5,
        dx = (b % W) - (a % W),
        dy = Math.floor(b / W) - Math.floor(a / W)
      let good = true
      const limit = (Math.abs(dx) + Math.abs(dy)) * 5
      for (let j = 1; j < limit; j++) {
        const t = Math.floor(x + (dx * j) / limit) + Math.floor(y + (dy * j) / limit) * W
        if (t !== tiles[0] && t !== tiles[Q] && m.heightMap[t] > 0) {
          good = false
          break
        }
      }
      if (good) break
    }
    const a = tiles[at]!,
      b = tiles[k]!,
      dx = (b % W) - (a % W),
      dy = Math.floor(b / W) - Math.floor(a / W)
    const pieces = Math.max(Math.abs(dx), Math.abs(dy))
    for (let j = 1; j < pieces; j += Math.max(2, Math.round(pieces * 0.35)))
      out.push(a + Math.round((dx * j) / pieces) + Math.round((dy * j) / pieces) * W)
    out.push(b)
    at = k
  }
  return out
}
function links(g: Ctx, props: Props, step: number, z: number, home: boolean) {
  const { w } = props,
    { map: m } = w,
    trade = filter(props, 'trade', 'routes', '商路')
  g.save()
  g.lineCap = 'round'
  g.lineJoin = 'round'
  for (const r of w.routes) {
    if (!r.path?.length) continue
    const major = r.sea && r.treaty
    if ((home && !major) || (!home && r.sea && !trade) || (!trade && z < 6) || (!trade && !r.sea && !r.fast))
      continue
    const shipments: Row[] = (r.shipments || []).filter((s: Row) => !props.goods || s.good === props.goods)
    if (props.goods && !shipments.length) continue
    const load = shipments.reduce((sum, s) => sum + s.qty, 0)
    if (!home && props.layer !== 'trade' && !major && !load && !r.fast && !r.blocked) continue
    if (z < 2 && !major && !load) continue
    const points = r.sea ? fairway(w, r.path) : r.path
    const path = line(m, points)
    const width = clip(1 + Math.log10(1 + load / 1000) * 0.52 + (major ? 0.8 : 0), 1, 4)
    g.globalAlpha = r.blocked ? 0.66 : load || major ? 1 : 0.4
    g.setLineDash([])
    g.strokeStyle = r.blocked ? '#f1e7cb' : r.sea ? '#102d30' : '#f4e6c1'
    g.lineWidth = (width + (major ? 2.8 : 1.75)) / step
    g.stroke(path)
    g.strokeStyle = r.blocked ? '#536665' : r.sea ? '#f1c273' : '#8c6037'
    g.setLineDash([(major ? 7 : 3.5) / step, (major ? 6 : 4.5) / step])
    g.lineWidth = width / step
    g.stroke(path)
    g.setLineDash([])
    const k = Math.floor(points.length * 0.54)
    if (k < 1) continue
    const a = points[k - 1]!,
      b = points[k]!,
      x = (b % m.width) + 0.5,
      y = Math.floor(b / m.width) + 0.5
    g.save()
    g.translate(x, y)
    g.scale(1 / step, 1 / step)
    if (r.blocked) {
      g.beginPath()
      g.moveTo(-4, -4)
      g.lineTo(4, 4)
      g.moveTo(4, -4)
      g.lineTo(-4, 4)
      g.lineWidth = 2
      g.stroke()
    } else if (load) {
      g.rotate(
        Math.atan2(Math.floor(b / m.width) - Math.floor(a / m.width), (b % m.width) - (a % m.width)) +
          (shipments[0]?.from === r.a ? 0 : Math.PI),
      )
      const arrow = new Path2D('M7 0L-5 -5-3 0-5 5Z')
      g.strokeStyle = ink
      g.fillStyle = '#efbf6c'
      g.lineWidth = 1.2
      g.fill(arrow)
      g.stroke(arrow)
    }
    g.restore()
  }
  if (props.layer === 'diplomacy') {
    for (const rel of w.relations)
      if (rel.trade || rel.alliance || rel.war || rel.embargo) {
        const a = w.polities[rel.a - 1],
          b = w.polities[rel.b - 1]
        if (!a || !b || a.dead || b.dead) continue
        const a1 = w.cities[a.capital - 1]?.tile,
          b1 = w.cities[b.capital - 1]?.tile
        if (a1 == null || b1 == null) continue
        g.strokeStyle = rel.war ? '#a73729' : rel.alliance ? '#236949' : rel.embargo ? '#503a39' : '#94702c'
        g.setLineDash([6 / step, 4 / step])
        g.lineWidth = 2.5 / step
        const x = (a1 % m.width) + 0.5,
          dx = span((b1 % m.width) - (a1 % m.width) + m.width / 2, m.width) - m.width / 2
        g.beginPath()
        g.moveTo(x, Math.floor(a1 / m.width) + 0.5)
        g.lineTo(x + dx, Math.floor(b1 / m.width) + 0.5)
        g.stroke()
      }
  }
  g.restore()
}
function extras(g: Ctx, props: Props, step: number, z: number) {
  const { w } = props,
    { map: m } = w
  if (filter(props, 'military', 'army', '军队')) {
    for (const a of w.wars)
      if (a.dead == null) {
        g.save()
        g.lineWidth = 2 / step
        g.strokeStyle = '#ab473a'
        g.setLineDash([4 / step, 3 / step])
        if (a.path?.length) g.stroke(line(m, a.path))
        g.setLineDash([])
        const t = a.position
        g.translate((t % m.width) + 0.5, Math.floor(t / m.width) + 0.5)
        g.scale(1 / step, 1 / step)
        g.lineWidth = 1.6
        g.strokeStyle = '#4e3c2b'
        g.fillStyle = '#bf5539'
        const flag = new Path2D('M0 3V-20 L14-15 0-11')
        g.fill(flag)
        g.stroke(flag)
        g.restore()
      }
  }
  if (filter(props, 'resources', '资源') && z >= 2) {
    for (const r of w.regions) {
      const first = ['copper', 'ironOre', 'coal', 'oil'].find((k) => r.resources[k])
      if (!first) continue
      const x = ((r.tile % m.width) + 0.5) * step,
        y = (Math.floor(r.tile / m.width) + 0.5) * step
      g.save()
      g.scale(1 / step, 1 / step)
      const s = first === 'copper' ? '铜' : first === 'ironOre' ? '铁' : first === 'coal' ? '煤' : '油'
      circle(g, x, y, 8, '#23423c', '#e5d694', 1)
      g.font = '11px ' + sans
      g.fillStyle = '#fff0c7'
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillText(s, x, y)
      g.restore()
    }
  }
}
export class MapPainter {
  surface = canvas(1, 1)
  background = canvas(1, 1)
  geometry?: Row
  revision = ''
  last?: World
  cache: Boundary = { key: '', borders: new Map() }
  token = ''
  mark?: Ink
  hits: Hit[] = []
  blocked: Box[] = []
  camera: Camera = { x: 0, y: 0, z: 1 }
  rect = { width: 1, height: 1, left: 0, top: 0, step: 1, fit: 1 }
  layers?: string
  tile(x: number, y: number, m: Row) {
    const { left, top, step } = this.rect
    const j = Math.floor((y - top) / step)
    if (j < 0 || j >= m.height) return -1
    return span(Math.floor((x - left) / step), m.width) + j * m.width
  }
  hit(x: number, y: number, touch = false) {
    let best: Hit | undefined,
      dist = Infinity
    for (const h of this.hits) {
      const d = Math.hypot(x - h.x, y - h.y)
      const score = d <= h.r ? d * 0.25 : h.box && overlap(h.box, box(x, y, 1, 1)) ? 2 : d
      if (score < dist && (d <= Math.max(h.r, touch ? 22 : 12) || score === 2)) {
        dist = score
        best = h
      }
    }
    return best
  }
  paint(
    props: Props,
    cam: Camera,
    width: number,
    height: number,
    dpr: number,
    tiles: number[] = [],
    cursor = -1,
  ) {
    const { w, preview, compact } = props,
      { map: m } = w,
      home = !!preview && !compact
    if (!m.width || !width || !height) return
    if (m !== this.geometry) {
      this.geometry = m
      // Sibling branches can edit different cells at the same revision.
      let shape = 0
      if (m.revision > 1)
        for (let i = 0; i < m.heightMap.length; i++)
          shape = (Math.imul(31, shape) + (m.heightMap[i] << 16) + (m.forest[i] << 8) + m.fertility[i]) | 0
      this.revision = String(shape)
    }
    const token = [
      w.seed,
      w.preset,
      m.width,
      m.revision,
      w.config.ocean,
      w.config.landmasses,
      w.config.meanTemp,
      m.land,
      this.revision,
    ].join('-')
    if (!this.mark || this.token !== token) {
      this.token = token
      this.mark = prepare(m)
      this.cache.key = ''
    }
    const mark = this.mark
    this.camera = cam
    this.hits = []
    const c = this.surface
    if (c.width !== Math.round(width * dpr)) c.width = Math.round(width * dpr)
    if (c.height !== Math.round(height * dpr)) c.height = Math.round(height * dpr)
    let g = this.background.getContext('2d', { alpha: false })!
    const rect = viewport(width, height, m, cam)
    this.rect = rect
    const { left, top, step } = rect,
      z = cam.z
    const repeat = m.width * step
    const origins: number[] = []
    for (let x = left - Math.ceil((left - 1) / repeat) * repeat; x < width; x += repeat) origins.push(x)
    const political = props.layer === 'political',
      neutral = props.layer === 'terrain'
    const shade = political
      ? w.regions.map((r) => r.polity + '.' + r.occupier).join(',') +
        '|' +
        w.polities.map((p) => p.kind).join(',')
      : ''
    const key = [
      token,
      cam.x,
      cam.y,
      z,
      width,
      height,
      dpr,
      props.layer,
      props.measure,
      props.goods,
      props.overlays.join('+'),
      props.low,
      shade,
      props.layer === 'diplomacy' ? props.selected : 0,
    ].join('/')
    if (this.layers !== key || (!political && !neutral && w !== this.last)) {
      this.layers = key
      this.last = w
      const bg = this.background
      if (bg.width !== c.width) bg.width = c.width
      if (bg.height !== c.height) bg.height = c.height
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.lineCap = 'round'
      g.lineJoin = 'round'
      waters(g, width, height, mark, left, top, step)
      for (const x of origins) {
        g.save()
        g.translate(x, top)
        g.scale(step, step)
        backdrop(g, m, mark, step, z >= 2)
        districts(g, props, mark, step, this.cache)
        riverInk(
          g,
          mark,
          step,
          z,
          filter(props, 'rivers', '河流') || props.layer === 'terrain' || home ? 1 : 0.72,
        )
        g.save()
        g.clip(mark.coast)
        g.scale(1 / step, 1 / step)
        g.globalAlpha = props.layer === 'terrain' || home ? 0.98 : props.layer === 'political' ? 0.84 : 0.42
        landscape(
          g,
          m,
          step,
          -(x + 20) / step,
          -(top + 20) / step,
          (width - x + 20) / step,
          (height - top + 20) / step,
          !!props.low,
        )
        g.restore()
        g.restore()
      }
      g.save()
      g.translate(left % mark.paper.width, top % mark.paper.height)
      g.fillStyle = g.createPattern(mark.paper, 'repeat')!
      g.fillRect(-360, -360, width + 720, height + 720)
      g.restore()
    }
    g = c.getContext('2d', { alpha: false })!
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.drawImage(this.background, 0, 0)
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.lineCap = 'round'
    g.lineJoin = 'round'
    for (const x of origins) {
      g.save()
      g.translate(x, top)
      g.scale(step, step)
      links(g, props, step, z, home)
      if (!home) extras(g, props, step, z)
      if (!home && step >= 16) {
        g.beginPath()
        g.strokeStyle = '#36483244'
        g.lineWidth = 0.65 / step
        for (let i = 0; i <= m.width; i++) {
          g.moveTo(i, 0)
          g.lineTo(i, m.height)
        }
        for (let i = 0; i <= m.height; i++) {
          g.moveTo(0, i)
          g.lineTo(m.width, i)
        }
        g.stroke()
      }
      if (!home) {
        g.fillStyle = '#f6ab4977'
        for (const tile of props.marked || []) g.fillRect(tile % m.width, Math.floor(tile / m.width), 1, 1)
        g.fillStyle = props.brushTool === 'erase' ? '#c242428f' : '#ffad548c'
        for (const tile of tiles) g.fillRect(tile % m.width, Math.floor(tile / m.width), 1, 1)
        if (cursor >= 0 && props.brush) {
          g.strokeStyle = '#fff4de'
          g.lineWidth = 2 / step
          const cx = (cursor % m.width) + 0.5,
            cy = Math.floor(cursor / m.width) + 0.5
          if (props.brushTool === 'rect') g.strokeRect(cx - 0.5, cy - 0.5, 1, 1)
          else circle(g, cx, cy, Math.max(0.5, props.brush - 0.35), '', '#fff3c5', 1.5 / step)
        }
      }
      g.restore()
    }
    if (home) {
      for (const [xx = 0, yy = 0, s = 1] of [
        [126, 49, 0.84],
        [130, 80, 1.1],
      ]) {
        const px = left + (xx + 0.5) * step,
          py = top + (yy + 0.5) * step
        ship(g, px, py, s * clip(step / 12, 0.69, 1.16), yy === 49)
        gulls(g, px + 20, py - 36, 0.98)
      }
    }
    this.labels(g, props, origins, home)
  }

  labels(g: Ctx, props: Props, origins: number[], home: boolean) {
    const { w, selected } = props,
      { map: m } = w,
      { width, height, top, step } = this.rect,
      z = this.camera.z
    const range = props.low ? 96 : 62
    const slots: Box[] = [...this.blocked],
      entries: { c: Settlement; x: number; y: number; capital: boolean; priority: number }[] = []
    for (const origin of origins)
      for (const c of w.cities) {
        if (!c.n) continue
        const capital = w.polities[c.polity - 1]?.capital === c.id
        const x = origin + ((c.tile % m.width) + 0.5) * step,
          y = top + (Math.floor(c.tile / m.width) + 0.5) * step
        if (x < -15 || x > width + 15 || y < -16 || y > height + 16) continue
        if (home && !capital && (width < 700 || y < 45 || y > height - 80 || x > width - 35)) continue
        if (!capital && z < 1.55 && c.id !== selected && !filter(props, 'cities', '聚落')) continue
        const priority =
          c.id === selected
            ? 5
            : props.follow?.includes(c.id)
              ? 4
              : c.famine
                ? 3
                : capital
                  ? 2
                  : c.port
                    ? 1
                    : 0
        entries.push({ c, x, y, capital, priority })
      }
    entries.sort((a, b) => b.priority - a.priority || b.c.n - a.c.n || a.c.id - b.c.id)
    // Place the selected marker first, then follow-ups and capitals. Nearby
    // names have four possible anchor points. Icons retain independent hits.
    for (const { x, y, c, capital } of entries) slots.push(box(x, y, capital ? 19 : 12, capital ? 19 : 12))
    for (let i = entries.length - 1; i >= 0; i--) {
      const { c, x, y, capital } = entries[i]!,
        p = w.polities[c.polity - 1]
      const camp = c.kind === 'camp' || c.kind === 'village',
        active = selected === c.id && !home
      const radius = clip(
        (capital ? 6.2 : 4.4) +
          (props.layer === 'military' ? Math.log10(1 + (c.army || 0)) : 0) +
          (home ? 1 : z >= 5 ? 1 : z < 1.5 ? -1 : 0),
        3.5,
        12,
      )
      if (active) {
        circle(g, x, y, radius + 9, '#ffd38166', ink, 2)
        circle(g, x, y, radius + 6, '', '#ffdd91', 2)
      }
      if (((home && capital) || z >= 4 || (camp && z >= 1.5) || (capital && z >= 1.6)) && !active) {
        fort(g, x, y - 8, home ? 1.08 : clip((z + 1) / 5, 0.83, 1.05), color(c.polity), camp)
      }
      if (c.port) {
        g.beginPath()
        g.arc(x, y, radius + 3, 0.06, 0.94 * Math.PI)
        g.strokeStyle = c.open ? ink : '#c74324'
        g.lineWidth = 2
        g.stroke()
      }
      circle(g, x, y, radius, c.famine ? '#b8462f' : active ? '#f5c67a' : ink, '#fff0c7', 1.9)
      if (capital && p?.kind === 'state') star(g, x, y, radius * 0.82, active ? ink : '#ffe1a0')
      if (camp && !active) circle(g, x, y, 2.2, '#ecad58', '', 0)
      if (filter(props, 'military', 'army') && c.army > 0) {
        g.save()
        g.translate(x + 9, y - 5)
        g.strokeStyle = ink
        g.lineWidth = 1.6
        const flag = new Path2D('M0 5V-16L11-12 0-8')
        g.fillStyle = '#bb4d34'
        g.fill(flag)
        g.stroke(flag)
        g.restore()
      }
    }
    const max = Math.max(4, Math.round((width * height) / (z < 2 ? 14400 : range * 60)))
    let labels = 0
    for (const { c, x, y, capital } of entries) {
      const active = selected === c.id && !home,
        p = w.polities[c.polity - 1]
      const hit: Hit = { x, y, id: c.id, tile: c.tile, r: capital ? 10 : 8 }
      this.hits.push(hit)
      if ((labels >= max && !active) || (home && ((!capital && width < 850) || width < 700))) continue
      let s = z < 1.55 && p?.kind === 'state' ? p.name : c.name
      if (s.length > 12) s = s.slice(0, 11) + '…'
      const size = active ? 16 : home ? (capital ? 17 : 14) : capital ? 15 : 13
      const len = Math.min(s.length * size + 12 + (active ? 14 : 0), width - 12)
      const leftFirst = c.tile % m.width < m.width / 2
      const gap = len / 2 + (active ? 17 : 10)
      const points = [
        [x - gap, y],
        [x + gap, y],
        [x, y + 26],
        [x, y - 48],
      ]
      if (!leftFirst) [points[0], points[1]] = [points[1]!, points[0]!]
      if (active) {
        points.unshift([x, y - 42])
        points.push([x - gap, y + 10], [x + gap, y + 10])
      }
      for (const a of points) {
        const [cx = 0, cy = 0] = a,
          b = box(cx, cy, len, active ? 32 : 22)
        if (
          b.x < 4 ||
          b.x + b.w > width - 4 ||
          b.y < 5 ||
          b.y + b.h > height - 5 ||
          slots.some((k) => overlap(k, b))
        )
          continue
        if (active) {
          g.beginPath()
          g.roundRect(b.x, b.y, b.w, b.h, 4)
          g.fillStyle = '#123436'
          g.fill()
          g.strokeStyle = '#edc77f'
          g.lineWidth = 1.2
          g.stroke()
          g.fillStyle = '#f8d79e'
          g.font = 'bold ' + size + 'px ' + serif
          g.textAlign = 'center'
          g.textBaseline = 'middle'
          g.fillText(s, cx, cy + 0.8, b.w - 6)
          if (cy === y - 42) {
            g.beginPath()
            g.moveTo(x - 6, b.y + b.h)
            g.lineTo(x, b.y + b.h + 7)
            g.lineTo(x + 6, b.y + b.h)
            g.fill()
          }
        } else label(g, s, cx, cy + 0.5, size)
        slots.push(b)
        hit.box = b
        labels++
        break
      }
    }
    if ((props.layer === 'political' || home) && z >= 1.55 && width > 550)
      for (const { c, x, y, capital } of entries) {
        const p = w.polities[c.polity - 1]
        if (!capital || p?.kind !== 'state') continue
        const text = p.name.split('').join(' '),
          size = home ? 23 : 19
        const dx = c.tile % m.width < m.width / 2 ? -1 : 1
        for (const [i = 0, j = 0] of [
          [dx * 10, -7],
          [dx * 13, 7],
          [dx * 17, -2],
          [dx * 7, -11],
        ]) {
          const cx = x + i * step,
            cy = y + j * step,
            b = box(cx, cy, size * text.length * 0.9, 33)
          if (
            b.x < 6 ||
            b.x + b.w > width ||
            b.y < 20 ||
            b.y + b.h > height ||
            slots.some((k) => overlap(k, b))
          )
            continue
          g.save()
          g.globalAlpha = 0.88
          label(g, text, cx, cy, size, true)
          g.restore()
          slots.push(b)
          break
        }
      }
    if (filter(props, 'events', '事件') && !home) {
      const clusters: { x: number; y: number; event: Row; n: number }[] = []
      for (const e of w.events.slice(-80).reverse()) {
        if ((!e.day && e.type !== 'intervention') || w.day - e.day > 360 || (z < 2 && !(e.severity >= 2)))
          continue
        const tile = e.tile ?? w.cities[(e.settlement || e.city) - 1]?.tile ?? w.regions[e.region - 1]?.tile
        if (tile == null) continue
        for (const origin of origins) {
          const x = origin + ((tile % m.width) + 0.5) * step + 18,
            y = top + (Math.floor(tile / m.width) + 0.5) * step - 20
          if (x < 0 || x > width || y < 0 || y > height) continue
          const near = clusters.find((q) => Math.hypot(q.x - x, q.y - y) < 25)
          if (near) {
            near.n++
            continue
          }
          clusters.push({ x, y, n: 1, event: { ...e, tile } })
        }
      }
      for (const { x, y, n, event } of clusters) {
        g.save()
        g.translate(x, y)
        g.rotate(Math.PI / 4)
        const r = n > 1 ? 9 : 5
        g.fillStyle = '#993e27'
        g.strokeStyle = '#ffe1a4'
        g.lineWidth = 1.5
        g.fillRect(-r, -r, r * 2, r * 2)
        g.strokeRect(-r, -r, r * 2, r * 2)
        g.restore()
        if (n > 1) {
          g.fillStyle = '#fff2c7'
          g.font = 'bold 11px ' + sans
          g.textAlign = 'center'
          g.textBaseline = 'middle'
          g.fillText(String(n), x, y)
        }
        this.hits.unshift({
          x,
          y,
          id: event.settlement || event.city || 0,
          tile: event.tile,
          event: n > 1 ? -1 : event.id,
          r: r * root2,
        })
      }
    }
  }
}
