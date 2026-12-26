import { describe, it, expect } from 'vitest'
import { applyCommand, ops, runRules, ruleShape } from '../src/sim/commands'
import { createWorld, advance, advanceOneDay, invariant, population } from '../src/sim/core'
import { cashTotal } from '../src/sim/economy'
import { cursor } from '../src/sim/config'
import { type Row, type World } from '../src/sim/state'
import { canonicalState, decode, snapshot, pack, type Block } from '../src/archive/codec'

const every = { kind: 'every', days: 1, anchor: 0 }
const money = (deltaMills: number, polity: number | string = 1) => ({ op: 'finance', polity, deltaMills })
const note = (name: string) => ({ op: 'mark', name })
const add = (actions: Row[], when: Row = every, limit = 1, cooldown = 1) => ({
  op: 'rule.add',
  rule: { when, do: actions, limit, cooldown },
})
const stock = (qty: number, settlement = 1) => ({ op: 'stock', settlement, good: 'food', qty })
const tax = (rate: number, days = 2) => ({ op: 'policy', polity: 1, set: { taxRate: rate }, days })
const port = (open: boolean, days = 2) => ({ op: 'port', settlement: 1, open, days })
const templates = new Map<string, World>()
function start(preset = 'river') {
  if (!templates.has(preset)) templates.set(preset, createWorld(preset))
  return structuredClone(templates.get(preset)!)
}
function saved(w: World) {
  const blocks = new Map<string, Block>()
  const state = snapshot(w, (ref, data) => blocks.set(ref.sha256, pack(data)))
  return decode(state, (id) => blocks.get(id)!)
}
type Case = {
  input: (w: World) => Row
  bad: Row
  assert: (a: World, b: World) => void
  preset?: string
  setup?: Row[]
}
const cases: Record<string, Case> = {
  world: {
    input: () => ({ set: { warAllowed: false, disasters: 0, researchRate: 0 } }),
    bad: { set: { founders: 4 } },
    assert: (_, b) => expect(b.rules).toMatchObject({ warAllowed: false, disasters: 0, researchRate: 0 }),
  },
  policy: {
    input: () => tax(0.14),
    bad: { set: { educationShare: 0.99 } },
    assert: (_, b) => expect(b.polities[0]!.policy.taxRate).toBe(0.14),
  },
  regime: {
    input: () => ({ polity: 1, system: 'charter', grantPrerequisites: true }),
    bad: { grantPrerequisites: false },
    assert: (_, b) => {
      expect(b.polities[0]!.system).toBe('charter')
      expect(b.polities[0]!.tech).toContain('civic')
    },
  },
  finance: {
    input: () => money(4321),
    bad: { deltaMills: -1000000000 },
    assert: (a, b) => expect(cashTotal(b) - cashTotal(a)).toBe(4321),
  },
  redistribute: {
    preset: 'strait',
    setup: [{ op: 'people', settlement: 1, delta: 1, cargo: { cash: 900000 } }],
    input: () => ({ polity: 1, strength: 1 }),
    bad: { strength: 1.1 },
    assert: (a, b) => {
      expect(cashTotal(a)).toBe(cashTotal(b))
      const incomes = b.cities.filter((c) => c.polity === 1).flatMap((c) => c.groups.map((g) => g.cash / g.n))
      expect(Math.max(...incomes) - Math.min(...incomes)).toBeLessThan(0.01)
    },
  },
  stock: {
    input: () => stock(1000),
    bad: { qty: -1e12 },
    assert: (a, b) => expect(b.cities[0]!.stock.food! - a.cities[0]!.stock.food!).toBe(1000),
  },
  grant: {
    input: () => ({ polity: 1, techId: 'writing', includeAncestors: true }),
    bad: { includeAncestors: false },
    assert: (_, b) => expect(b.polities[0]!.tech).toContain('writing'),
  },
  pact: {
    input: () => ({ a: 1, b: 2, kind: 'establishTrade' }),
    bad: { b: 1 },
    assert: (_, b) => expect(b.relations.find((r) => r.a === 1 && r.b === 2)?.trade).toBe(true),
  },
  port: {
    preset: 'strait',
    input: () => port(false),
    bad: { days: 0 },
    assert: (_, b) => expect(b.cities[0]!.open).toBe(false),
  },
  weather: {
    input: (w) => ({ regionIds: [w.cities[0]!.region], rainFactor: 0.25, tempDelta: -2, days: 3 }),
    bad: { rainFactor: -1 },
    assert: (_, b) =>
      expect(b.regions[b.cities[0]!.region - 1]).toMatchObject({ rainFactor: 0.25, tempDelta: -2 }),
  },
  disaster: {
    input: (w) => ({ regionIds: [w.cities[0]!.region], kind: 'flood', strength: 0.5 }),
    bad: { strength: 2 },
    assert: (a, b) => expect(b.cities[0]!.stock.food).toBe(a.cities[0]!.stock.food! * 0.95),
  },
  terrain: {
    input: (w) => ({ runs: [[w.cities[0]!.tile, 1]], tool: 'lift', value: 5, relocation: 'reject' }),
    bad: { value: 6001 },
    assert: (a, b) => expect(b.map.heightMap[a.cities[0]!.tile]).toBe(a.map.heightMap[a.cities[0]!.tile] + 5),
  },
  seaLevel: {
    input: () => ({ value: -1, relocation: 'reject' }),
    bad: { value: -501 },
    assert: (a, b) => expect(b.seaLevel).toBe(a.seaLevel - 1),
  },
  people: {
    input: () => ({ settlement: 1, delta: 40, cargo: { food: 3000, cash: 1090 }, culture: 2, faith: 0 }),
    bad: { delta: -801 },
    assert: (a, b) => {
      expect(population(b) - population(a)).toBe(40)
      expect(b.highWater - a.highWater).toBe(40)
      expect(cashTotal(b) - cashTotal(a)).toBe(1090)
      expect(b.cities[0]!.cultures[2]).toBe(40)
    },
  },
  found: {
    input: (w) => ({
      targetTile: w.regions.find((r) => !r.polity && r.area > 12 && r.T > 0.75)!.tile,
      n: 80,
      name: '新谷营地',
    }),
    bad: { n: 49 },
    assert: (a, b) => {
      expect(population(b) - population(a)).toBe(80)
      expect(cashTotal(b) - cashTotal(a)).toBe(200000)
      expect(b.cities.at(-1)?.name).toBe('新谷营地')
    },
  },
  split: {
    preset: 'strait',
    input: (w) => ({ polity: 1, regions: [w.cities[1]!.region] }),
    bad: { regions: [] },
    assert: (a, b) => {
      expect(b.polities.length - a.polities.length).toBe(1)
      expect(b.cities[1]!.polity).toBe(5)
    },
  },
  merge: {
    input: () => ({ polity: 1, into: 2 }),
    bad: { into: 1 },
    assert: (a, b) => {
      expect(b.polities[0]!.dead).toBe(a.day)
      expect(b.cities[0]!.polity).toBe(2)
    },
  },
  dissolve: {
    input: () => ({ polity: 1, disposition: 'autonomy' }),
    bad: { disposition: 'discard' },
    assert: (a, b) => {
      expect(b.polities[0]!.dead).toBe(a.day)
      expect(cashTotal(a)).toBe(cashTotal(b))
    },
  },
  person: {
    input: (w) => ({ personId: 1, set: { intellect: w.people[0]!.intellect ? 0 : 100, lifespan: 150 } }),
    bad: { set: { military: -1 } },
    assert: (a, b) => {
      expect(a.people[0]!.intellect).not.toBe(b.people[0]!.intellect)
      expect(b.people[0]!.lifespan).toBe(150)
    },
  },
  'effect.end': {
    setup: [tax(0.47)],
    input: () => ({ effectId: 1 }),
    bad: { effectId: 0 },
    assert: (_, b) => {
      expect(b.effects).toHaveLength(0)
      expect(b.polities[0]!.policy.taxRate).toBe(0.06)
    },
  },
  'rule.add': {
    input: () => add([money(3)]),
    bad: { rule: add([money(3)], every, 10001).rule },
    assert: (_, b) => expect(b.auto[0]!.count).toBe(0),
  },
  'rule.toggle': {
    setup: [add([money(9)])],
    input: () => ({ ruleId: 1, enabled: false }),
    bad: { enabled: 0 },
    assert: (_, b) => expect(b.auto[0]!.enabled).toBe(false),
  },
  'rule.remove': {
    setup: [add([money(9)])],
    input: () => ({ ruleId: 1 }),
    bad: { ruleId: 2 },
    assert: (_, b) => expect(b.auto).toHaveLength(0),
  },
  mark: {
    input: () => ({ name: '秋收 · 第一季' }),
    bad: { name: 'x'.repeat(101) },
    assert: (_, b) => expect(b.events.at(-1)?.reason).toBe('秋收 · 第一季'),
  },
}
describe('I01 · 事务校验与保护点', () => {
  it('字典中的每项操作都有独立样本', () => expect(Object.keys(cases).sort()).toEqual(Object.keys(ops).sort()))
  for (const [op, fixture] of Object.entries(cases))
    it(
      op + ' 的预览、取消、越界、原子拒绝、完整确认',
      () => {
        const genesis = start(fixture.preset)
        const base = fixture.setup ? applyCommand(genesis, fixture.setup) : genesis
        const root = canonicalState(base),
          at = cursor(base),
          n = base.events.length
        const action = { op, ...fixture.input(base) }
        const preview = applyCommand(base, [action], at)
        fixture.assert(base, preview)
        invariant(preview)
        expect(cursor(preview)).toEqual({ day: at.day, seq: at.seq + 1 })
        expect(() => applyCommand(base, [note('不应提交'), { ...action, ...fixture.bad }], at)).toThrow()
        expect(() =>
          applyCommand(base, [action, { op: 'policy', polity: 1, set: { badProperty: true } }], at),
        ).toThrow()
        expect(base.events).toHaveLength(n)
        expect(cursor(base)).toEqual(at)
        expect(canonicalState(base)).toBe(root)
        const commit = applyCommand(base, [action], at)
        expect(canonicalState(commit)).toBe(canonicalState(preview))
        expect(commit.events.slice(n)).toEqual(preview.events.slice(n))
        expect(() => applyCommand(commit, [action], at)).toThrow(/STALE_CURSOR/)
      },
      30000,
    )
  it('同日锁叠加、提前解除、到期恢复与日内顺序', () => {
    const original = start('strait')
    const one = applyCommand(original, [port(false, 10), tax(0.24, 8)])
    const two = applyCommand(one, [port(true, 2), tax(0.45, 3)])
    expect(two.seq).toBe(2)
    advance(two, 2)
    expect(two.cities[0]!.open).toBe(true)
    advance(two, 3)
    expect(two.cities[0]!.open).toBe(false)
    expect(two.polities[0]!.policy.taxRate).toBe(0.45)
    advance(two, 4)
    expect(two.polities[0]!.policy.taxRate).toBe(0.24)
    const manual = applyCommand(two, [{ op: 'effect.end', effectId: 2 }])
    expect(manual.polities[0]!.policy.taxRate).toBe(0.06)
    advance(manual, 11)
    expect(manual.cities[0]!.open).toBe(true)
    expect(original.cities[0]!.open).toBe(true)
    expect(original.seq).toBe(0)
  })
  it('预算在当前与未来政策解除时都不超过 100%，相同到期日允许整组调配', () => {
    const p = (set: Row, days?: number) => ({ op: 'policy', polity: 1, set, ...(days ? { days } : {}) })
    const low = applyCommand(start(), [p({ welfareShare: 0.01 }, 20)])
    expect(() => applyCommand(low, [p({ educationShare: 0.45 })])).toThrow(/预算/)
    const temp = applyCommand(low, [p({ educationShare: 0.45 }, 20)])
    expect(() => applyCommand(temp, [{ op: 'effect.end', effectId: 1 }])).toThrow(/预算/)
    advance(temp, 21)
    expect(temp.polities[0]!.policy).toMatchObject({ welfareShare: 0.28, educationShare: 0.12 })
  })
  it('手动覆盖相乘自然灾害，最近覆盖解除后露出早先字段', () => {
    const w = start(),
      id = w.cities[0]!.region
    const rain = (rainFactor: number, days: number) => ({ op: 'weather', regionIds: [id], rainFactor, days })
    const one = applyCommand(w, [rain(0.25, 5), { op: 'weather', regionIds: [id], tempDelta: 3, days: 1 }])
    const two = applyCommand(one, [
      rain(0.5, 3),
      { op: 'disaster', regionIds: [id], kind: 'drought', strength: 1, days: 2 },
    ])
    const r = two.regions[id - 1]!
    advance(two, 1)
    expect(r.rain).toBeCloseTo(r.baseRain * 0.5 * 0.35, 4)
    expect(r.tempDelta).toBe(3)
    advance(two, 3)
    expect(r.tempDelta).toBe(0)
    expect(r.rain).toBeCloseTo(r.baseRain * 0.5, 4)
    advance(two, 4)
    expect(r.rainFactor).toBe(0.25)
    advance(two, 6)
    expect(r.rainFactor).toBe(1)
  })
  it('拒绝越权字段、错误工具、重复写入与超长批次，无主聚落可从母城实际迁出', () => {
    const w = start(),
      found = { op: 'found', ...cases.found!.input(w) },
      terrain = { op: 'terrain', ...cases.terrain!.input(w) }
    for (const changes of [
      [{ op: 'foreign' }],
      [{ ...terrain, tool: 'seaLevel' }],
      [{ ...terrain, relocation: 'discard' }],
      [{ ...found, source: 0 }],
      [{ op: 'people', settlement: 1, culture: 0, delta: 1 }],
      [tax(0.2), tax(0.1)],
      [stock(-5), stock(5)],
      [money(1), money(3)],
      [],
      Array.from({ length: 65 }, () => note('过长')),
    ]) {
      expect(() => applyCommand(w, changes)).toThrow()
    }
    const moved = applyCommand(w, [{ ...found, source: 1 }])
    expect(cashTotal(moved)).toBe(cashTotal(w))
    expect(population(moved)).toBe(population(w))
    expect(moved.cities[0]!.n).toBe(w.cities[0]!.n - 80)
    expect(moved.highWater).toBe(w.highWater)
    expect(moved.cities.at(-1)?.stock.food).toBe(160000)
    invariant(moved)
  })
})
describe('I02 · 同一日界单轮规则', () => {
  it('同日先提交的规则获胜，后发冲突原子拒绝，动态最富国全读同一时点', () => {
    const w = applyCommand(start(), [
      add([money(7, 2)]),
      add([money(3, 2), stock(900)]),
      add([money(6, '$richest')]),
    ])
    advanceOneDay(w)
    expect(w.polities[0]!.treasury).toBe(6)
    expect(w.polities[1]!.treasury).toBe(7)
    expect(w.cities[0]!.stock.food).toBe(4800000)
    expect(w.auto.map((r) => r.count)).toEqual([1, 0, 1])
    expect(w.auto[1]!.error).toMatch(/冲突/)
    expect(w.seq).toBe(0)
  })
  it('玩家锁优先，失效对象整组拒绝，受限规则不触发第二轮', () => {
    const w = applyCommand(start(), [
      tax(0.33),
      add([tax(0.1)]),
      add([money(100), stock(1, 9999)]),
      add([note('一次')]),
      add([money(9)], { kind: 'event', type: 'mark' }),
    ])
    advanceOneDay(w)
    expect(w.polities[0]!.policy.taxRate).toBe(0.33)
    expect(w.external).toBe(0)
    expect(w.auto.map((r) => r.count)).toEqual([0, 0, 1, 0])
    expect(w.events.filter((e) => e.type === 'skipped')).toHaveLength(2)
    expect(w.events.filter((e) => e.type === 'mark')).toHaveLength(1)
  })
  it('实际建国事件只发一笔款，恢复后的计数与摘要一致', () => {
    const w = applyCommand(start(), [
      add([money(1000, '$subject')], { kind: 'event', type: 'state', filter: { polity: 1 } }, 8, 1),
    ])
    advance(w, 719)
    const restored = saved(w)
    for (const copy of [w, restored]) {
      advance(copy, 800)
      expect(copy.auto[0]!.count).toBe(1)
      expect(copy.events.filter((e) => e.type === 'automatic' && e.deltaMills === 1000)).toHaveLength(1)
      expect(copy.auto[0]!.source).toBe(copy.first.state.id)
    }
    expect(canonicalState(w)).toBe(canonicalState(restored))
  })
  it('重复事件编号去重、边沿触发需退出后重新命中', () => {
    const rule = add([note('发生')], { kind: 'event', type: 'famine' }, 4)
    const w = applyCommand(start(), [
      rule,
      add(
        [note('越界')],
        { kind: 'cross', metric: 'treasury', scope: { polity: 1 }, direction: 'up', value: 10 },
        4,
      ),
    ])
    const e = { id: 101, type: 'famine' }
    runRules(w, [e, e])
    expect(w.auto[0]!.count).toBe(1)
    let x = applyCommand(w, [money(10)])
    advance(x, 4)
    expect(x.auto[1]!.count).toBe(1)
    x = applyCommand(x, [money(-1)])
    advanceOneDay(x)
    x = applyCommand(x, [money(1)])
    advanceOneDay(x)
    expect(x.auto[1]!.count).toBe(2)
  })
  it('安放 64 条规则边界、128 项每日动作限制与停用', () => {
    const actions = Array.from({ length: 8 }, () => note('标记'))
    const rules = Array.from({ length: 64 }, () => add(actions, every, 1, 30))
    const installed = applyCommand(start(), rules)
    expect(() => applyCommand(installed, [add([money(1)])])).toThrow(/64/)
    const w = applyCommand(installed, [{ op: 'rule.toggle', ruleId: 1, enabled: false }])
    advance(w, 2)
    expect(w.events.filter((e) => e.type === 'mark')).toHaveLength(128)
    expect(w.auto[0]!.count).toBe(0)
    expect(w.auto[17]!.error).toMatch(/配额/)
    expect(w.auto[17]!.count).toBe(0)
  })
  it('禁止未知嵌套动作、非法参数、脚本、地址和危险对象键', () => {
    for (const r of [
      add([money(1)], every, 0),
      add([money(1)], every, 1, 0),
      add([money(1)], { kind: 'every', days: 0, anchor: 0 }),
      add([{ op: 'rule.add', rule: {} }]),
      add([{ op: 'world', set: { disasters: 0 } }]),
      add([{ op: 'finance', polity: 1 }]),
      add([{ op: 'weather', regionIds: 1, days: 30, rainFactor: 0.5 }]),
      add([{ op: 'policy', polity: 1, set: { outside: 1 } }]),
      add([{ op: 'stock', settlement: 1, good: 'unknown', qty: 3 }]),
      add([port(false, -1)]),
      add([note('<script>1</script>')]),
      add([note('https://example.com')]),
      add([note('javascript:void(0)')]),
      add([money(Number.NaN)]),
      add([money(1, '$event')]),
      add([note('空')], { kind: 'cross', scope: { id: -1 }, metric: 'food', direction: 'up', value: 1 }),
      add([note('空')], { kind: 'event', type: 'famine', filter: JSON.parse('{"__proto__":1}') }),
      add(Array.from({ length: 9 }, () => note('九项'))),
    ])
      expect(() => ruleShape(r.rule)).toThrow()
  })
})
