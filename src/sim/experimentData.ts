import type { Row } from './state'

export const templates = ['上游少雨', '港口仍开着', '无战世界', '教育先行', '机器归谁', '蝴蝶效应', '自定义']
export const defaultMeasures = [
  'localStock',
  'seaImports',
  'warDead',
  'localLiteracy',
  'automation',
  'territory',
  'pop',
] as const
export const indicators: Record<string, string> = {
  localStock: '当地口粮库存 · 人月',
  localFood: '当地人均消费 · 份/月',
  localMoves: '当地净迁徙 · 人/季',
  localHunger: '当地饥荒月数 · 月',
  rain: '当地年化雨量 · 毫米',
  water: '当地水分系数',
  localImports: '当地口粮进口 · 人月',
  seaImports: '海运口粮进口 · 人月',
  landImports: '陆运口粮进口 · 人月',
  localPrice: '当地口粮价格 · 厘/份',
  partnerIncome: '平沙港实际收入 · 篮/人',
  localLiteracy: '当地识字率',
  educationPaid: '当月政府教育支出 · 记账单位',
  welfarePaid: '当月实际福利 · 记账单位',
  territory: '所属政体领地 · 区',
  techCount: '所属政体已知技术 · 项',
  pop: '全球人口 · 人',
  states: '存续国家 · 个',
  bands: '独立部落 · 个',
  wars: '累计战争 · 场',
  warDead: '累计战亡 · 人',
  military: '当月军饷 · 记账单位',
  perCapita: '月人均实际增加值 · 记账单位',
  gdp: '月实际增加值 · 记账单位',
  happiness: '全球幸福度',
  automation: '实际自动化占比',
  inequality: '人口加权的当地基尼系数',
  unemployment: '全球失业率',
  literacy: '全球识字率',
  realIncome: '人均实际收入 · 篮/月',
  consumption: '人均口粮消费 · 份/月',
  debt: '各国总债务 · 记账单位',
  treasury: '各国国库 · 记账单位',
  trade: '月贸易量 · 整单位',
  inventions: '全球发明 · 项',
  famine: '饥荒聚落 · 个',
  stock: '全球口粮库存 · 人月',
  food: '全球粮储 · 月',
}
export const interpolate = (a: number[], p: number) => {
  if (!a.length) return null
  const b = a.slice().sort((x, y) => x - y),
    pos = p * (b.length - 1)
  return b[Math.floor(pos)]! + (b[Math.ceil(pos)]! - b[Math.floor(pos)]!) * (pos % 1)
}
export function compare(rows: Row[], group: number, k: string) {
  const differences: number[] = []
  for (const r of rows.filter((v) => v.group === group)) {
    const ref = rows.find((v) => v.group === 0 && v.seed === r.seed)
    if (
      !ref?.error &&
      !r.error &&
      ref?.last?.[k] != null &&
      r.last?.[k] != null &&
      r.last.day === ref.last.day
    )
      differences.push(r.last[k] - ref.last[k])
  }
  return {
    count: differences.length,
    mean: differences.length ? differences.reduce((n, v) => n + v, 0) / differences.length : null,
    p10: interpolate(differences, 0.1),
    median: interpolate(differences, 0.5),
    p90: interpolate(differences, 0.9),
  }
}
export function divergence(ref?: Row, variant?: Row) {
  if (!ref?.decisions || !variant?.decisions || ref.error || variant.error) return null
  for (let i = 0; i < Math.max(ref.decisions.length, variant.decisions.length); i++) {
    const a = ref.decisions[i],
      b = variant.decisions[i]
    if (a?.[0] !== b?.[0] || a?.[1] !== b?.[1]) return Math.min(a?.[0] ?? Infinity, b?.[0] ?? Infinity)
  }
  return null
}
export function csvField(v: unknown) {
  if (v == null) return ''
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : ''
  const s = String(v)
  return '"' + (/^[\s\uFEFF]*[=+@\-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"'
}
export function csvText(rows: Row[], params: Row, title: string) {
  const cols = Object.keys(indicators)
  const count = rows.filter((r) => !!r.root && !r.error).length
  const failed = rows.filter((r) => r.error).length
  const header = [
    '世界',
    '模板',
    '种子',
    '组号',
    '引擎版本',
    '规则摘要',
    '起点摘要',
    '结果摘要',
    '组数',
    '样本成功数',
    '样本失败数',
    '起点日',
    '终点日',
    '设定天数',
    '有效配对数',
    '错误原因',
    '创世配置',
    '本组干预',
    '首个不同政策日',
    ...cols.map((k) => indicators[k]),
    ...cols.map((k) => '与基线差值 · ' + indicators[k]),
  ]
  const data = [header.map(csvField).join(',')]
  for (const r of rows) {
    const ref = rows.find((a) => a.seed === r.seed && a.group === 0)
    const pairs = rows.filter(
      (row) =>
        row.group === r.group &&
        !row.error &&
        row.root &&
        rows.some((a) => a.seed === row.seed && !a.group && a.root && !a.error),
    )
    const values = cols.map((k) => (r.error ? null : r.last?.[k]))
    const difference = cols.map((k) =>
      r.error || ref?.error || r.last?.[k] == null || ref?.last?.[k] == null ? null : r.last[k] - ref.last[k],
    )
    data.push(
      [
        title,
        templates[params.kind],
        r.seed,
        r.group,
        r.engine,
        r.rulesHash,
        r.initial,
        r.root,
        params.variants + 1,
        count,
        failed,
        r.start,
        r.last?.day,
        params.days,
        pairs.length,
        r.error || '',
        JSON.stringify(r.config),
        JSON.stringify(r.changes),
        divergence(ref, r),
        ...values,
        ...difference,
      ]
        .map(csvField)
        .join(','),
    )
  }
  return '\uFEFF' + data.join('\r\n')
}
