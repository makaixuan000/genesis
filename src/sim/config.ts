import worlds from '../../spec/worlds.json'
import tech from '../../spec/tech.json'
import economy from '../../spec/economy.json'
import type { Config, Row } from './state'
export { worlds, tech, economy }
export const worldKeys =
  'meanTemp renewal disasters aggression researchRate diffusion fertilityScale lifespan warAllowed'.split(' ')
export const policyKeys = [
  ...Object.keys(economy.policy),
  'corruption',
  'tolerance',
  'ownership',
  'automationCap',
  'stance',
]
export const frozen = ['landmasses', 'ocean', 'initialPeople', 'founders', 'size']
export function check(value: unknown, reason = '参数无效'): asserts value {
  if (!value) throw Error(reason)
}
export function integer(v: number, min = 0, max = Number.MAX_SAFE_INTEGER) {
  check(Number.isSafeInteger(v) && v >= min && v <= max, '需要 ' + min + ' 至 ' + max + ' 的整数')
  return v
}
export function range(v: number, min = 0, max = 1) {
  check(Number.isFinite(v) && v >= min && v <= max, '超出范围 ' + min + ' 至 ' + max)
  return v
}
export function keys(obj: Row, allowed: string[]) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj), '需要键值对象')
  for (const k of Object.keys(obj)) check(allowed.includes(k), '不支持的字段 ' + k)
}
export function validateField(k: string, v: any) {
  if (k === 'size') check(typeof v === 'string' && Object.hasOwn(worlds.sizes, v), '地图尺寸无效')
  else if (k === 'warAllowed') check(typeof v === 'boolean', '战争开关无效')
  else {
    const [min, max, step] = (worlds.limits as Row)[k]
    range(v, min, max)
    check(Math.abs(Math.round(v / step) - v / step) < 0.000001, k + ' 不符合步长 ' + step)
  }
}
export function config(preset = 'river', overrides: Row = {}): Config {
  const p = worlds.presets.find((a) => a.id === preset)
  check(p, '未知剧场')
  keys(overrides, Object.keys(worlds.base))
  const c: Config = {
    ...worlds.base,
    ...p.overrides,
    preset,
    startYear: p.startYear,
    stage: p.stage,
    settlementsPerFounder: p.settlementsPerFounder,
    start: p.start,
    terrain: p.terrain,
  }
  for (const [k, v] of Object.entries(overrides)) {
    validateField(k, v)
    check(preset === 'dawn' || !frozen.includes(k) || v === c[k], '剧场锁定该字段，请选择万年长河')
    c[k] = v
  }
  check(
    c.initialPeople >= 50 * c.founders,
    '每个部落至少 50 人，请增加人口至 ' + 50 * c.founders + ' 或减少部落。',
  )
  return c
}
export function inputs(c: Config) {
  return Object.fromEntries(Object.keys(worlds.base).map((k) => [k, c[k]]))
}
export interface Cursor {
  day: number
  seq: number
}
export const cursor = (w: Cursor) => ({ day: w.day, seq: w.seq })
export const cmp = (a: Cursor, b: Cursor) => a.day - b.day || a.seq - b.seq
const y0 = (y: number) => (y > 0 ? y - 1 : y)
export function calendar(start: number, d: number) {
  const q = Math.max(0, d - 1),
    n = y0(start) + Math.floor(q / 360)
  return { year: n >= 0 ? n + 1 : n, month: Math.floor((q % 360) / 30) + 1, date: (q % 30) + 1 }
}
export function dayOf(start: number, y: number, m = 12, d = 30) {
  check(Number.isInteger(y) && y !== 0, '没有第 0 年')
  return (y0(y) - y0(start)) * 360 + (integer(m, 1, 12) - 1) * 30 + integer(d, 1, 30)
}
export function date(start: number, d: number) {
  const a = calendar(start, d)
  return (
    (d === 0 ? '创世 · ' : '') +
    (a.year < 0 ? '前' : '') +
    Math.abs(a.year) +
    '年 ' +
    a.month +
    '月' +
    a.date +
    '日'
  )
}
export function linkData(c: Config) {
  const def = config(c.preset)
  const overrides = Object.fromEntries(
    Object.keys(worlds.base)
      .sort()
      .filter((k) => k !== 'seed' && c[k] !== def[k])
      .map((k) => [k, c[k]]),
  )
  return (
    '#g=' +
    btoa(JSON.stringify({ generator: 1, overrides, preset: c.preset, rules: 1, seed: c.seed, v: 1 }))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '')
  )
}
export function fromLink(hash: string) {
  check(/^#g=[a-zA-Z0-9_-]{1,4096}$/.test(hash), '创世链接长度或编码无效')
  const data = JSON.parse(atob(hash.slice(3).replaceAll('-', '+').replaceAll('_', '/')))
  keys(data, ['generator', 'overrides', 'preset', 'rules', 'seed', 'v'])
  check(
    data.v === 1 &&
      data.rules === 1 &&
      data.generator === 1 &&
      typeof data.preset === 'string' &&
      typeof data.seed === 'number' &&
      data.overrides &&
      !('seed' in data.overrides),
    '创世链接不兼容',
  )
  keys(data.overrides, Object.keys(worlds.base))
  return config(data.preset, { ...data.overrides, seed: data.seed })
}
