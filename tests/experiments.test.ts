import { it, expect, describe } from 'vitest'
import { createWorld, advance } from '../src/sim/core'
import { compare, experiment, interpolate } from '../src/sim/experiment'
import { csvField, csvText, divergence } from '../src/sim/experimentData'
import { canonicalState, rulesHash } from '../src/archive/codec'
import type { Row, World } from '../src/sim/state'

const samples = new Map<string, World>()
function get(key = 'river') {
  if (!samples.has(key)) samples.set(key, createWorld(key))
  return structuredClone(samples.get(key)!)
}
const run = (w: World, params: Row) =>
  experiment(
    w,
    params,
    () => {},
    () => false,
  )

describe('X01 · 配对实验', () => {
  it('相同处理零差，空基线缺失，失败变体不伪造零，恢复仅重跑失败组', async () => {
    const w = get(),
      before = canonicalState(w)
    const p = { kind: 6, days: 30, custom: [[], [{ op: 'port', settlement: 1, open: false }]], variants: 2 }
    const rows = await run(w, p)
    expect(rows).toHaveLength(3)
    expect(rows[0]!.root).toBe(rows[1]!.root)
    expect(rows[2]!.error).toContain('NO_PORT')
    expect(compare(rows, 2, 'gdp')).toEqual({ count: 0, mean: null, p10: null, p90: null, median: null })
    expect(compare(rows, 1, 'warDead')).toMatchObject({ count: 1, mean: 0 })
    expect(rows[0]!.curve[0].localFood).toBeNull()
    let called = 0
    const again = await experiment(
      w,
      { ...p, rows },
      (a) => {
        if (a.record) called++
      },
      () => false,
    )
    expect(again).toHaveLength(3)
    expect(called).toBe(1)
    expect(canonicalState(w)).toBe(before)
  })
  it('每个模板实际改变一项，原线不写，日期、海陆与福利指标对齐', async () => {
    for (const kind of [0, 1, 2, 3, 4, 5]) {
      const w = get(kind === 1 ? 'strait' : kind === 4 ? 'machine' : 'river')
      advance(w, 30)
      const before = canonicalState(w)
      const rows = await run(w, { kind, days: 90, variants: kind === 4 ? 3 : 1 })
      expect(rows.every((r) => !r.error)).toBe(true)
      expect(rows.every((r) => r.initial === before && r.last.day === 120)).toBe(true)
      expect(rows[0]!.changes).toHaveLength(0)
      expect(rows[1]!.changes).toHaveLength(1)
      if (kind === 0) expect(rows[1]!.changes[0].rainFactor).toBe(0.25)
      if (kind === 1) {
        expect(rows[0]!.curve[1].seaImports).toBeGreaterThan(0)
        expect(rows[1]!.curve[1].seaImports).toBe(0)
        expect(rows[1]!.last.partnerIncome).toBeGreaterThanOrEqual(0)
      }
      if (kind === 2) expect(rows[1]!.changes[0].set.warAllowed).toBe(false)
      if (kind === 3) expect(rows[1]!.changes[0].set.educationShare).toBeCloseTo(0.17)
      if (kind === 4)
        expect(rows.slice(1).map((r) => r.changes[0].set.ownership)).toEqual(['shared', 'public', 'private'])
      if (kind === 5) expect(rows.every((r) => r.decisions[0][0] === 90)).toBe(true)
      expect(canonicalState(w)).toBe(before)
    }
  })
  it('中断后只续未完成样本，同一种子同一起点，自最大种子回绕，分位线性插值', async () => {
    const w = createWorld('river', { seed: 4294967295 }),
      done: Row[] = []
    const params = { kind: 6, batch: true, days: 1, start: 30, variants: 1, count: 2, custom: [[]] }
    await expect(
      experiment(
        w,
        params,
        (x) => {
          if (x.record) done.push(x.record)
        },
        () => done.length === 1,
      ),
    ).rejects.toThrow('任务已取消')
    const again = await run(w, { ...params, rows: done })
    expect(again.map((r) => r.seed)).toEqual([4294967295, 4294967295, 0, 0])
    expect(again.every((r) => r.start === 30 && r.last.day === 31)).toBe(true)
    expect(compare(again, 1, 'gdp')).toMatchObject({ count: 2, mean: 0, median: 0 })
    expect(interpolate([0, 10, 30], 0.9)).toBe(26)
    expect(divergence({ decisions: [[90, '甲']] }, { decisions: [[90, '乙']] })).toBe(90)
  })
})
describe('X02 · 实验数据导出', () => {
  it('逗号、换行、引号、公式样式文本与负数', async () => {
    const w = get(),
      p = { kind: 6, days: 30, variants: 1, count: 1, custom: [[]] }
    const rows = await run(w, p)
    const output = csvText(rows, p, '=1+1,青汊"川"\n月')
    expect(output.startsWith('\uFEFF')).toBe(true)
    expect(output).toContain('"\'=1+1,青汊""川""\n月')
    expect(output).toContain('有效配对数')
    expect(output).toContain(rulesHash)
    expect(output).toContain(rows[0]!.root)
    expect(csvField(-12.5)).toBe('-12.5')
    expect(csvField('+12')).toBe('"\'+12"')
  })
})
