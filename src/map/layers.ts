import { type World, type Row, type Settlement, clip } from '../sim/state'
import { color, type Ctx, type Ink, borderPath } from './ink'
export type Camera = { x: number; y: number; z: number }
export type Props = {
  w: World
  layer: string
  overlays: string[]
  selected: number
  onSelect: (id: number, tile: number) => void
  focus?: { tile: number; zoom?: number }
  preview?: boolean
  compact?: boolean
  brush?: number
  brushTool?: 'circle' | 'rect' | 'erase'
  onBrush?: (tiles: number[], erase?: boolean) => void
  marked?: number[]
  canvasOnly?: boolean
  low?: boolean
  reduced?: boolean
  onCamera?: (view: Camera) => void
  camera?: Camera
  goods?: string
  measure?: string
  follow?: number[]
  onEvent?: (id: number) => void
}
const cool = ['#f2e5b6', '#cfce90', '#8aba8d', '#458e84', '#1f5c62']
const heat = ['#4a8e99', '#a2c1b0', '#e8dca3', '#db9968', '#a14836']
const diverge = ['#b85d40', '#e4a36a', '#e5d29d', '#91be9a', '#3a817b']
const schemes: Record<string, [string, string[], string, string]> = {
  terrain: ['海拔', ['#bad0a9', '#e4d9ac', '#d0ad78', '#a58e6b', '#eee5d0'], '海岸', '6000 米'],
  political: ['国境与活动区', [1, 2, 3, 4, 5, 6].map(color), '部落', '国家'],
  population: ['区域均值 · 人 / 标准格', cool, '1', '1万+'],
  economy: ['本年产出 · 千', cool, '≤ 0', '100万+'],
  perCapita: ['本年人均产出', cool, '≤ 0', '100+'],
  military: ['兵力 · 人', heat, '0', '1万+'],
  trade: ['双向货运量', cool, '0', '1万+'],
  technology: ['最高技术时代', cool, '史前', '星际'],
  culture: ['主要文化', [1, 2, 3, 4, 5, 6].map(color), '', ''],
  faith: ['主流信仰', ['#c6bca1', ...[1, 2, 3, 4, 5].map(color)], '无信仰', ''],
  happiness: ['人口加权幸福度', diverge, '低', '高'],
  climate: ['气温 · °C', heat, '−15', '40'],
  rain: ['年化雨量 · 毫米', cool, '0', '3000+'],
  drought: ['干旱强度', heat, '0', '100%'],
  diplomacy: ['外交关系', diverge, '敌对', '友好'],
  food: ['库存口粮 · 月', diverge, '不足1', '4+'],
}
export function legend(props: Props) {
  let key = props.layer
  if (key === 'climate' && ['rain', 'drought'].includes(props.measure || '')) key = props.measure!
  if (key === 'economy' && props.measure === 'perCapita') key = 'perCapita'
  const [label, colors, low, high] = schemes[key] || schemes.terrain!
  return { key, label: key === 'diplomacy' && !props.selected ? '请点选参照国' : label, colors, low, high }
}
export const filter = (props: Props, key: string, ...other: string[]) =>
  props.layer === key || [key, ...other].some((k) => props.overlays.includes(k))
export type Boundary = { key: string; borders: Map<number, Path2D> }
export function districts(g: Ctx, props: Props, mark: Ink, step: number, cache: Boundary) {
  const { w, selected, preview } = props,
    { key, colors } = legend(props)
  const { map: m } = w,
    source = w.cities[selected - 1]?.polity
  if (key === 'terrain' && !preview) return
  const ownership = w.regions.map((r) => r.polity)
  const token = ownership.join(',')
  if (cache.key !== token) {
    cache.key = token
    cache.borders = borderPath(m, [0, ...ownership])
  }
  const polity = key === 'political',
    cityByRegion = new Map<number, Settlement>()
  for (const c of w.cities) if (c.n) for (const id of c.hinterland || [c.region]) cityByRegion.set(id, c)
  const rgba = g.globalAlpha
  const routes = new Map<number, number>()
  if (key === 'trade')
    for (const r of w.routes) {
      const used = props.goods
        ? r.shipments.filter((s: Row) => s.good === props.goods).reduce((n: number, s: Row) => n + s.qty, 0)
        : r.used
      routes.set(r.a, (routes.get(r.a) || 0) + used)
      routes.set(r.b, (routes.get(r.b) || 0) + used)
    }
  const happiness = new Map<number, [number, number]>()
  if (key === 'happiness')
    for (const c of w.cities) {
      const q = happiness.get(c.region) || [0, 0]
      q[0] += c.n * c.happiness
      q[1] += c.n
      happiness.set(c.region, q)
    }
  g.save()
  g.clip(mark.coast)
  if (!polity) {
    const shade = (v: number) => colors[clip(Math.floor(v * 5), 0, 4)]!
    const log = (v: number, top = 4) => Math.log10(Math.max(1, v)) / top
    for (const r of w.regions) {
      const path = mark.districts.get(r.id)
      if (!path) continue
      const c = cityByRegion.get(r.id),
        p = w.polities[r.polity - 1]
      let tone = '',
        mix = false
      if (key === 'population' && c) tone = shade(log(c.n / Math.max(1, c.area || r.area)))
      if ((key === 'economy' || key === 'perCapita') && c && w.day >= 30)
        tone = shade(
          log(
            (c.yearGdp || c.gdp) / (key === 'economy' ? 1000 : Math.max(c.n, 1)),
            key === 'economy' ? 6 : 2,
          ),
        )
      if (key === 'military' && c) tone = shade(log(c.army))
      if (key === 'trade' && c && w.day >= 30) tone = shade(log((routes.get(c.id) || 0) / 1000))
      if (key === 'technology' && p) tone = shade((p.stage || 0) / 8)
      if ((key === 'culture' || key === 'faith') && c) {
        const group = key === 'faith' ? 'faith' : 'culture'
        tone = c[group] ? color(c[group]) : '#c6bca1'
        mix = Object.keys(c[group + 's'] || {}).length > 1
      }
      if (key === 'happiness' && c) {
        const hh = happiness.get(c.region)!
        tone = shade(hh[0] / hh[1])
      }
      if (key === 'climate') tone = shade((r.temp + 15) / 55)
      if (key === 'rain') tone = shade(r.rain / 3000)
      if (key === 'drought') tone = shade(r.drought)
      if (key === 'diplomacy' && p && source) {
        const rel = w.relations.find(
          (k) => (k.a === source && k.b === p.id) || (k.b === source && k.a === p.id),
        )
        if (rel) tone = shade((rel.rho + 1) / 2)
        if (p.id === source) tone = '#f1c67e'
      }
      if (key === 'food' && c && c.n) tone = shade((c.stock.food || 0) / 5000 / c.n)
      g.globalAlpha = tone ? 0.86 : 0.38
      g.fillStyle = tone || '#9e9d90'
      g.fill(path)
      if (((!tone && r.polity) || mix) && step >= 2) {
        g.save()
        g.clip(path)
        g.strokeStyle = '#324f5055'
        g.lineWidth = 1 / step
        const px = r.tile % m.width,
          py = Math.floor(r.tile / m.width)
        g.beginPath()
        for (let x = px - 18; x <= px + 18; x += 7 / step) {
          g.moveTo(x - 9, py + 9)
          g.lineTo(x + 9, py - 9)
        }
        g.stroke()
        g.restore()
      }
    }
  }
  g.lineJoin = 'round'
  for (const [id, path] of cache.borders) {
    const band = w.polities[id - 1]?.kind === 'band'
    if (polity) {
      g.fillStyle = color(id)
      g.globalAlpha = preview ? 0.37 : 0.65
      g.fill(path)
    }
    if (
      key === 'political' ||
      key === 'military' ||
      key === 'diplomacy' ||
      key === 'technology' ||
      key === 'trade'
    ) {
      g.setLineDash(band ? [3 / step, 2 / step] : [])
      g.globalAlpha = preview ? 0.47 : polity ? 0.88 : 0.7
      g.lineWidth = (band ? 1.3 : 2.8) / step
      g.strokeStyle = '#5c5037'
      g.stroke(path)
      if (!band) {
        g.lineWidth = 1.1 / step
        g.strokeStyle = '#f6e8bc'
        g.stroke(path)
      }
    }
  }
  g.globalAlpha = rgba
  g.setLineDash([])
  for (const r of w.regions)
    if (r.occupier) {
      const p = mark.districts.get(r.id)
      if (!p) continue
      g.save()
      g.clip(p)
      g.strokeStyle = color(r.occupier)
      g.lineWidth = 3 / step
      g.beginPath()
      const x = r.tile % m.width,
        y = Math.floor(r.tile / m.width)
      for (let i = -32; i < 32; i += 8 / step) {
        g.moveTo(x + i - 12, y + 12)
        g.lineTo(x + i + 12, y - 12)
      }
      g.stroke()
      g.restore()
    }
  g.restore()
}
