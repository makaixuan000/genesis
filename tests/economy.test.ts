import { describe, it, expect } from 'vitest'
import { createWorld, advance, applyCommand, population, invariant } from '../src/sim/core'
import { economyMonth, cashTotal, migrate, expand, births, people, splitBonds } from '../src/sim/economy'
import { Production } from '../src/sim/eco/production'
import { quote, affordable, vitalRates, invoice, mul, divide, spoil } from '../src/sim/eco/math'
import { modifiers } from '../src/sim/social/research'
import { type World, type Row } from '../src/sim/state'
const cache = new Map<string, World>()
function get(preset: string) {
  if (!cache.has(preset))
    cache.set(
      preset,
      preset === 'dawn'
        ? createWorld('dawn', { size: 'small', founders: 1, initialPeople: 100 })
        : createWorld(preset),
    )
  return structuredClone(cache.get(preset)!)
}
function fixedMonth(famine = false) {
  const w = get('dawn'),
    s = w.cities[0]!,
    r = w.regions[s.region - 1]!
  r.T = r.W = r.F = 1
  r.area = 4
  if (famine) {
    s.stock.food = 10000
    s.disabled = 30
  }
  w.day = 30
  economyMonth(w)
  invariant(w)
  return s
}
describe('E01 · 数量与定价', () => {
  it('直接运行生产、分配和月结，正常与限工饥荒', () => {
    const c = fixedMonth()
    expect(c.work.forage).toBe(44000)
    expect(c.ledger.food).toMatchObject({
      opening: 75000,
      produced: 110000,
      consumed: 100000,
      loss: 850,
      closing: 84150,
    })
    expect(c.coverage).toBe(1)
    expect(quote(100000, 185000, 1000)).toBe(917)
    const d = fixedMonth(true)
    expect(d.ledger.food).toMatchObject({
      opening: 10000,
      produced: 50000,
      consumed: 60000,
      loss: 0,
      closing: 0,
    })
    expect(d.coverage).toBe(0.6)
    expect(quote(100000, 60000, 1000)).toBe(1072)
    expect(vitalRates(0.4, 0, 0, 0, 0, 0, 1, 90)).toEqual({ b: 0.0186, m: 0.0778 })
  })
  it('合并进位、现金缩单、空价不动、价格边界与亿级尾差', () => {
    expect(invoice(1234, 1350, 0.1, 0.04)).toEqual({
      qty: 1234,
      amount: 1666,
      shipping: 167,
      tariff: 67,
      total: 1900,
    })
    expect(affordable(1234, 1899, 1350, 0.1, 0.04).qty).toBe(1233)
    expect(quote(0, 0, 1031, 1000)).toBe(1031)
    expect(quote(1, 0, 8000, 1000)).toBe(8000)
    expect(quote(0, 1, 250, 1000)).toBe(250)
    expect(spoil(10000000000000, 10, 1)).toEqual([100000000000, 0])
    expect(divide(10000000000, [3e12, 2e12, 1e12], [1, 2, 3])).toEqual([5000000000, 3333333333, 1666666667])
    expect(mul(10000000000000, 1000, 1000)).toEqual(10000000000000)
  })
})
describe('E02 · 共仓与劳动', () => {
  it('空仓石木自举、矿山耗尽、两路不得重复扣原料', () => {
    const w = get('dawn'),
      s = w.cities[0]!,
      r = w.regions[s.region - 1]!,
      p = w.polities[0]!
    s.stock.tools = 0
    r.hills = true
    r.resources.wood = 10000
    r.resources.coal = 100
    p.tech = ['tools0', 'hearth', 'trails', 'domestication', 'metallurgy']
    p.mod = modifiers(p.tech)
    const plan = new Production(w, s)
    plan.make('tools', 1200)
    expect(s.stock.tools).toBeGreaterThan(0)
    expect(s.work.handTools).toBeGreaterThan(0)
    plan.make('coal', 300)
    expect(s.stock.coal).toBeLessThanOrEqual(100)
    expect(r.resources.coal! + s.stock.coal!).toBe(100)
    plan.make('steel', 1000)
    expect(s.stock.steel).toBe(0)
    s.stock.timber = 1000
    plan.places.forest = false
    const old = s.ledger.timber.input
    plan.make('housing', 1000)
    plan.make('tools', 10000)
    expect(s.ledger.timber.input - old + s.stock.timber!).toBe(1000)
    expect(s.humanWork).toBeLessThanOrEqual(plan.total)
  })
  it('断电时不能转移机器工月，军人不重复上岗，正常有电受设备和能源约束', () => {
    const w = get('machine'),
      s = w.cities[0]!
    s.army = 1000
    s.stock.solar = 0
    s.stock.coal = 0
    s.stock.copper = 0
    s.stock.electronics = 0
    for (const id of s.hinterland) {
      w.regions[id - 1]!.resources.coal = 0
      w.regions[id - 1]!.resources.copper = 0
    }
    const plan = new Production(w, s)
    plan.run()
    expect(s.powerOutput).toBe(0)
    expect(s.robotWork).toBe(0)
    expect(s.workSupply).toBe((Math.floor(s.n * 0.5) - 1000) * 1000)
    const varied = get('machine')
    advance(varied, 360)
    expect(varied.cities.some((c) => c.robotWork > 0 && c.powerOutput > 0)).toBe(true)
    for (const c of varied.cities) {
      expect(c.robotWork).toBeLessThanOrEqual(c.robotCapacity)
      expect(c.robotWork).toBeLessThanOrEqual(c.robotPower * 10)
      expect(c.humanWork).toBeLessThanOrEqual(c.workSupply)
    }
    invariant(varied)
  })
})
describe('E03 · 财政、信用和发行', () => {
  it('外部改变的资金单列，债券可转移，违约同时注销债权债务', () => {
    const base = get('strait')
    let w = applyCommand(base, [
      { op: 'people', settlement: 1, delta: 200, cargo: { cashMills: 1234 } },
      { op: 'finance', polity: 1, deltaMills: 15000 },
    ])
    expect(w.highWater).toBe(240200)
    expect(cashTotal(w) - base.initialCash).toBe(16234)
    const p = w.polities[0]!,
      q = w.polities[1]!,
      s = w.cities[0]!
    s.cash += p.treasury
    p.treasury = 0
    p.bonds = [{ city: 1, group: s.groups[0]!.id, amount: 100000, due: 30, late: 0 }]
    p.debt = 100000
    splitBonds(p, q, 1, 4)
    expect(p.debt).toBe(75000)
    expect(q.debt).toBe(25000)
    p.policy.taxRate = 0
    p.policy.tariffRate = 0
    p.policy.ownership = 'shared'
    for (let i = 0; i < 3; i++) {
      w.day += 30
      economyMonth(w)
      invariant(w)
    }
    expect(p.defaultUntil).toBe(810)
    expect(p.debt).toBe(0)
    expect(p.bonds).toEqual([])
    w = applyCommand(w, [{ op: 'regime', polity: 1, system: 'parliament', grantPrerequisites: true }])
    invariant(w)
    expect(w.polities[0]!.system).toBe('parliament')
  })
  it('高水位发行只在总人口刷新纪录时触发，百亿人口利率运算不截断', () => {
    const w = get('dawn'),
      s = w.cities[0]!
    people(w, s, 1e10 - 100)
    s.capacity = s.n
    s.birthCarry = 0
    s.deathCarry = 0
    s.coverage = 1
    w.day = 360
    births(w)
    expect(s.n).toBe(10012000000)
    expect(w.issued).toBe(12000000 * 2500)
    invariant(w)
    const v = w.issued
    w.rules.fertilityScale = 0
    births(w)
    expect(w.issued).toBe(v)
    invariant(w)
  })
})
describe('E04 · 市场与运输', () => {
  it('两向共用运力，封闭期间保留陆路，到期恢复资格，24 月连续核算', () => {
    const a = get('strait')
    advance(a, 30)
    const route = a.routes.find((r) => r.a === 1 && r.b === 7 && r.sea)!
    expect(route.baseCap).toBe(8500000)
    expect(route.shipments.some((r: Row) => r.from === 7 && r.good === 'food' && r.amount > 0)).toBe(true)
    expect(route.shipments.some((r: Row) => r.from === 1 && r.good === 'tools' && r.amount > 0)).toBe(true)
    const b = applyCommand(a, [{ op: 'port', settlement: 1, open: false, days: 360 }])
    let count = 0
    advance(b, 720, (v) => {
      if (v.day === 391) expect(v.cities[0]!.open).toBe(true)
      if (v.day % 30) return
      if (v.day <= 390) {
        count++
        expect(
          v.routes.filter((r) => r.sea && r.a === 1).every((r) => r.used === 0 && r.blocked === '人为封港'),
        ).toBe(true)
        expect(v.routes.some((r) => !r.sea && r.a === 1 && !r.blocked)).toBe(true)
      }
      for (const r of v.routes) {
        expect(r.used).toBeLessThanOrEqual(r.cap)
        expect(r.used).toBe(r.shipments.reduce((x: number, i: Row) => x + i.qty, 0))
        for (const d of r.shipments) expect(d.total).toBe(d.amount + d.tariff + d.shipping)
      }
      invariant(v)
    })
    expect(count).toBe(12)
    advance(a, 720)
    invariant(a)
    expect(a.cities[0]!.cash).toBeGreaterThanOrEqual(0)
  })
})
describe('E05 · 人口与承载', () => {
  it('两股移民争抢五个余位，同季只搬迁一次，人口与现金不变', () => {
    const w = get('river')
    const a = w.cities[0]!,
      b = w.cities[1]!,
      c = w.cities[2]!
    for (const s of w.cities) {
      s.qValues = [0, 0, 0]
      s.capacity = s.n
    }
    c.qValues = [1, 1, 1]
    c.capacity = c.n + 5
    w.routes = w.routes.filter((r) => r.b === 3 && (r.a === 1 || r.a === 2))
    a.famine = b.famine = true
    const before = population(w)
    migrate(w)
    expect(c.migration).toBe(5)
    expect(a.migration + b.migration).toBe(-5)
    expect(population(w)).toBe(before)
    invariant(w)
  })
  it('末人死亡触发终局，旧世界及账户仍可读取', () => {
    const start = get('dawn')
    const w = applyCommand(start, [{ op: 'people', settlement: 1, delta: -99 }])
    w.rules.fertilityScale = 0
    w.cities[0]!.deathCarry = 999999
    advance(w, 720)
    expect(w.extinct).toBe(true)
    expect(population(w)).toBe(0)
    expect(population(start)).toBe(100)
    invariant(w)
  })
})
describe('E06 · 拓殖储备', () => {
  it('600 人有压力时先蓄粮，满 4 月后迁移 100 人及原账户物资', () => {
    const w = createWorld('dawn', { size: 'small', founders: 1, initialPeople: 600 })
    const s = w.cities[0]!
    s.capacity = 630
    s.stock.food = 1200000
    w.day = 360
    expand(w)
    expect(w.cities).toHaveLength(1)
    s.stock.food = 2400000
    const original = s.stock.tools!
    w.day = 720
    expand(w)
    expect(w.cities.map((c) => c.n)).toEqual([500, 100])
    expect(w.cities[1]!.stock.food).toBe(200000)
    expect(w.cities[1]!.stock.tools! + s.stock.tools!).toBe(original)
    expect(s.stock.food).toBe(2200000)
    invariant(w)
  })
})
