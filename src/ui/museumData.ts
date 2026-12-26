import type { Row, World } from '../sim/state'
import { date } from '../sim/config'

export type Scope = 'world' | 'polity' | 'city'
export type Landmark = {
  name: string
  symbol: string
  criterion: string
  note?: string
  day?: number
  end?: number
  seq?: number
  event?: number
  ongoing?: boolean
}
export function landmarks(w: World, events: Row[]): Landmark[] {
  const out: Landmark[] = []
  function first(name: string, symbol: string, criterion: string, e?: Row, note?: string) {
    const entry: Landmark = { name, symbol, criterion }
    if (e) Object.assign(entry, { day: e.day, seq: e.seq, event: e.id, note: note || e.reason })
    out.push(entry)
  }
  const raised = events.find((e) => e.type === 'upgrade' && e.after === 'city')
  const urban = ['strait', 'machine'].includes(w.preset)
  first(
    '第一座城市',
    'tower',
    '人口达到 2,500，连续十二月非粮岗位达四分之一，并有道路或港口。',
    urban ? { day: 0, seq: 0 } : raised,
    urban ? '创世时已有城市，早期沿革未记录。' : raised?.nameAtTime,
  )
  const state = events.find((e) => e.type === 'state')
  first(
    '首个国家',
    'banner',
    '农业定居、人口、口粮与凝聚力达到要求，或邻近部落通过联合动议。',
    urban ? { day: 0, seq: 0 } : state,
    urban ? '创世时已有国家。' : state?.nameAtTime,
  )
  const sea = events.find((e) => e.type === 'seaTrade' && e.deep)
  first(
    '首次远洋通商',
    'hull',
    '远洋航线首次完成货物交易。',
    sea,
    sea ? sea.nameAtTime + ' → ' + (w.cities[sea.to - 1]?.name || '外港') : undefined,
  )
  const dynasty: Landmark = {
    name: '最长王朝',
    symbol: 'crown',
    criterion: '按王朝或立宪王室同一家系连续执政天数排序，延续中计至当前。',
  }
  let length = -1
  for (const p of w.polities)
    for (const reign of p.dynasties || []) {
      const end = reign.end ?? p.dead ?? w.day,
        days = end - reign.start
      if (days > length) {
        length = days
        const king = w.people[reign.leader - 1]
        Object.assign(dynasty, {
          day: reign.start,
          end,
          ongoing: reign.end == null && p.dead == null,
          note: p.name + ' · ' + (king?.name || '首任') + '家系 · ' + days.toLocaleString('zh-CN') + ' 日',
        })
      }
    }
  out.push(dynasty)
  const migration: Landmark = {
    name: '最大迁徙潮',
    symbol: 'path',
    criterion: '同日成功迁入各地的总人数，含拓殖，不计出生与玩家从域外调入的人口。',
  }
  const byDay = new Map<number, number>()
  for (const e of events) if (e.type === 'migration') byDay.set(e.day, (byDay.get(e.day) || 0) + e.count)
  let peak = 0
  for (const [day, n] of byDay)
    if (n > peak) {
      peak = n
      Object.assign(migration, { day, note: n.toLocaleString('zh-CN') + ' 人迁往新家园' })
    }
  out.push(migration)
  const conflict: Landmark = {
    name: '阵亡最多的战争',
    symbol: 'swords',
    criterion: '同一场战争中双方累计阵亡人数最多的记录，含仍在进行的战事。',
  }
  let deaths = -1
  for (const t of w.wars)
    if (t.lossA + t.lossB > deaths) {
      deaths = t.lossA + t.lossB
      Object.assign(conflict, {
        day: t.start,
        end: t.dead ?? w.day,
        ongoing: t.dead == null,
        event: t.event,
        note:
          w.polities[t.a - 1]!.name +
          ' 与 ' +
          w.polities[t.b - 1]!.name +
          ' · ' +
          deaths.toLocaleString('zh-CN') +
          ' 人阵亡',
      })
    }
  out.push(conflict)
  const orbital = events.find((e) => e.type === 'orbit')
  first(
    '首次进入轨道',
    'orbit',
    '完成载人航天研究后，连续工程累计十二个完整供给月。',
    orbital,
    orbital?.nameAtTime,
  )
  const craft = events.find((e) => e.type === 'voyage')
  first(
    '第一艘深空船',
    'star',
    '完成深空远航研究，实际投入轨道组件、口粮、电力与研究经费，累计至少二十四个月。',
    craft,
    craft?.nameAtTime,
  )
  return out
}

export const measures: Record<string, [string, string, string, number?]> = {
  pop: ['人口', '人', 'wpc'],
  food: ['口粮库存', '月', 'wpc'],
  happiness: ['幸福度', '%', 'wpc', 100],
  gdp: ['实际增加值', '记账单位', 'wpc'],
  migration: ['聚落净迁入', '人', 'pc'],
  trade: ['贸易量', '整单位', 'w'],
  treasury: ['国库', '记账单位', 'wp'],
  debt: ['政府债务', '记账单位', 'wp'],
  tech: ['已知技术合计', '项', 'wp'],
  states: ['国家数量', '个', 'w'],
  bands: ['部落数量', '个', 'w'],
  famine: ['饥荒聚落', '处', 'w'],
  stock: ['库存口粮', '整单位', 'w'],
  perCapita: ['实际人均增加值', '记账单位 / 人', 'w'],
  coverage: ['口粮满足率', '%', 'w', 100],
  unemployment: ['失业率', '%', 'w', 100],
  automation: ['机械岗位率', '%', 'w', 100],
  literacy: ['识字率', '%', 'w', 100],
  inequality: ['各地不均程度均值', '指数', 'w'],
  pollution: ['污染指数', '%', 'w', 100],
  military: ['军饷', '记账单位', 'w'],
  wars: ['累计战争', '场', 'w'],
  warDead: ['累计阵亡', '人', 'w'],
  consumption: ['人均消费口粮', '整单位 / 人', 'w'],
  realIncome: ['实际人均收入', '基础篮子', 'w'],
}
export function available(k: string, scope: Scope, annual: boolean) {
  return (
    measures[k]![2].includes(scope[0]!) &&
    (annual || scope !== 'polity' || !['treasury', 'debt', 'tech'].includes(k))
  )
}
export function readValue(m: Row, scope: Scope, id: number, k: string): number | null {
  const scale = measures[k]?.[3] || 1
  if (scope === 'world') return Number.isFinite(m[k]) ? m[k] * scale : null
  if (scope === 'polity' && ['treasury', 'debt', 'tech'].includes(k)) {
    const a = m.regimes?.find((a: Row) => a[0] === id)
    if (!a) return null
    return k === 'tech' ? a[2] : (k === 'treasury' ? a[3] : a[4]) / 1000
  }
  const cells = scope === 'city' ? [m.cities[id - 1]] : m.cities.filter((s: Row) => s[5] === id)
  let n = 0,
    total = 0
  for (const c of cells)
    if (c && c[0] > 0) {
      n += c[0]
      if (k === 'pop') total += c[0]
      if (k === 'gdp') total += c[2]
      if (k === 'happiness') total += c[3] * c[0]
      if (k === 'food') total += c[1] * c[0]
      if (k === 'migration') total += c[4]
    }
  if (!n) return null
  return (scale * total) / (['happiness', 'food'].includes(k) ? n : 1)
}
export type Series = { name: string; points: [number, number | null][] }
// Preserve both extrema and the first / last point in every viewport bucket.
export function reduceSeries(series: Series[], buckets = 90): Series[] {
  return series.map(({ name, points }) => {
    if (points.length <= 4 * buckets) return { name, points }
    const width = Math.ceil(points.length / buckets)
    const selected = new Set<number>()
    for (let j = 0; j < points.length; j += width) {
      const end = Math.min(j + width, points.length)
      let lo = j,
        hi = j
      selected.add(j)
      selected.add(end - 1)
      for (let i = j; i < end; i++) {
        const y = points[i]![1]
        if (y == null) {
          selected.add(i)
          continue
        }
        if (y < (points[lo]![1] ?? Infinity)) lo = i
        if (y > (points[hi]![1] ?? -Infinity)) hi = i
      }
      selected.add(lo)
      selected.add(hi)
    }
    return { name, points: [...selected].sort((a, b) => a - b).map((i) => points[i]!) }
  })
}
export function csvCell(value: unknown) {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '缺失'
  let s = String(value ?? '缺失')
  if (/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(s)) s = "'" + s
  return '"' + s.replaceAll('"', '""') + '"'
}
export function historyCsv(
  w: World,
  series: Series[],
  k: string,
  annual: boolean,
  branch: string,
  engine: string,
) {
  const [title, unit] = measures[k]!
  const rows: unknown[][] = [
    ['种子', '时间线', '引擎', '完成日', '日期', '统计口径', '指标', '单位', ...series.map((s) => s.name)],
  ]
  for (const [i, [d]] of (series[0]?.points || []).entries()) {
    rows.push([
      w.seed,
      branch,
      engine,
      d,
      date(w.config.startYear, d),
      annual ? '年末' : '月末',
      title,
      unit,
      ...series.map((s) => s.points[i]![1] ?? '缺失'),
    ])
  }
  return '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n')
}
