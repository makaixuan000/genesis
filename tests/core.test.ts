import { expect, test } from 'vitest'
import { advance, createWorld, applyCommand, invariant, advanceOneDay } from '../src/sim/core'
import { rand32, type Row, type World } from '../src/sim/state'
import { config, calendar, dayOf, fromLink, linkData, cursor } from '../src/sim/config'
import { canonicalState, snapshot, pack, decode, type Block } from '../src/archive/codec'
import { headwaters } from '../src/sim/geo'
import scenarios from '../spec/scenarios.json'
import { compare, experiment } from '../src/sim/experiment'
const round = (w: World) => {
  const blocks = new Map<string, Block>()
  const s = snapshot(w, (r, b) => blocks.set(r.sha256, pack(b)))
  return decode(s, (id) => blocks.get(id)!)
}
test('C01 随机和日期向量', () => {
  expect([
    rand32(20261226, 0, 'terrain', 512, 'rain'),
    rand32(20261226, 30, 'market', 12, 'choice'),
    rand32(20261226, 30, 'market', 12, 'choice', 1),
    rand32(20261226, 3600001, 'politics', 104, 'succession'),
  ]).toEqual([3374502515, 1074108180, 2074195731, 1120405798])
  for (const d of [1, 29, 30, 90, 360, 3600, 3600000, 3600001]) {
    const { year, month, date } = calendar(-10000, d)
    expect(year).not.toBe(0)
    expect(dayOf(-10000, year, month, date)).toBe(d)
  }
  expect(calendar(-10000, 3600001).year).toBe(1)
})
test('W02 X02 起点验证及极值', () => {
  for (const seed of [0, 4294967295]) {
    const c = config('dawn', { seed, warAllowed: false, researchRate: 0 })
    expect(fromLink(linkData(c))).toEqual(c)
  }
  expect(() => config('dawn', { initialPeople: 100 })).toThrow()
  expect(() => config('river', { founders: 7 })).toThrow()
  expect(() => fromLink('#g=' + btoa('{"v":9}'))).toThrow()
  expect(() => createWorld('dawn', { initialPeople: 1e10 })).toThrow()
})
test('C03 I01 I02 事务原子、锁覆盖、规则争用', () => {
  const base = createWorld('river'),
    root = canonicalState(base)
  const tax = (taxRate: number, days: number) => ({ op: 'policy', polity: 1, set: { taxRate }, days })
  const pay = { op: 'finance', polity: 1, deltaMills: 99 }
  expect(() => applyCommand(base, [pay, tax(2, 30)])).toThrow()
  expect(() => applyCommand(base, [pay], { day: 0, seq: 1 })).toThrow()
  expect(() => applyCommand(base, [{ op: 'mark', name: '<script>' }])).toThrow()
  let w = applyCommand(applyCommand(base, [tax(0.4, 10)]), [tax(0.2, 5)])
  expect(w.seq).toBe(2)
  advance(w, 6)
  expect(w.polities[0]!.policy.taxRate).toBe(0.4)
  advance(w, 11)
  expect(w.polities[0]!.policy.taxRate).toBe(0.06)
  const rule = {
    op: 'rule.add',
    rule: { when: { kind: 'every', days: 1, anchor: 0 }, do: [pay], cooldown: 1, limit: 1 },
  }
  w = applyCommand(applyCommand(w, [rule]), [rule])
  advanceOneDay(w)
  expect(w.external).toBe(99)
  expect(w.auto[1]!.error).toBeTruthy()
  expect(canonicalState(base)).toEqual(root)
})
test('X01 配对及零差', async () => {
  const w = createWorld('river')
  const result = await experiment(
    w,
    { kind: 6, days: 60, custom: [[]] },
    () => {},
    () => false,
  )
  expect(result[0]!.root).toBe(result[1]!.root)
  expect(compare(result, 1, 'pop')).toMatchObject({ count: 1, mean: 0, p90: 0 })
  expect(w.day).toBe(0)
})
for (const row of scenarios)
  test('场景 ' + row.id, () => {
    const base = createWorld(row.preset),
      root = canonicalState(base),
      results: Row = {}
    let reference = '',
      events = ''
    for (const mode of [0, 1, 2]) {
      let w = structuredClone(base),
        branch: World | undefined
      const upper = headwaters(w, w.cities[0]!.region)
      let rain = false,
        closed = 0,
        paid = false,
        robots = false,
        why = false,
        secure = true
      function observe(w: World) {
        if (w.day === 30) {
          paid = w.routes.some((r) =>
            r.shipments.some(
              (x: Row) => x.from === 7 && x.to === 1 && x.good === 'food' && x.qty > 0 && x.amount > 0,
            ),
          )
        }
        if (w.day === 390 && row.preset === 'river')
          rain = upper.some(
            (id: number) =>
              w.regions[id - 1]!.rainFactor === 0.25 && w.regions[id - 1]!.rain < w.regions[id - 1]!.baseRain,
          )
        if (w.day % 30 === 0) {
          if (row.preset === 'strait' && w.day >= 60 && w.day <= 390) {
            const routes = w.routes.filter((r) => r.sea && (r.a === 1 || r.b === 1))
            if (!w.cities[0]!.open && routes.every((r) => !r.used)) closed++
            why = why || routes.some((r) => !!r.blocked)
          }
          if (row.preset === 'machine') {
            for (const p of w.polities) if (p.welfarePaid > p.welfareBudget) secure = false
            for (const s of w.cities) {
              if (s.robotWork > 0) robots = true
              if (s.robotWork > s.robotCapacity || s.robotWork > s.powerOutput * 10)
                throw Error(
                  '自动化供电 ' + w.day + ' ' + s.robotWork + ' ' + s.robotCapacity + ' ' + s.powerOutput,
                )
            }
          }
        }
        if (w.day === 391 && row.preset === 'strait') results.reopenOn391 = w.cities[0]!.open
        if (w.day === 1081)
          results.rainOverrideExpiresOn1081 =
            !w.effects.some((e) => e.op === 'weather') &&
            upper.every((id: number) => w.regions[id - 1]!.rainFactor === 1)
        if (w.day === 31) results.seqZeroOn31 = w.seq === 0
      }
      function play(to: number) {
        if (mode === 0) while (w.day < to) observe(advanceOneDay(w))
        else advance(w, to, observe)
      }
      for (const ev of row.events) {
        play(ev.day)
        expect(w.seq).toBe(ev.seq)
        const changes: Row[] = structuredClone(ev.changes)
        for (const c of changes) if (c.regionIds === '$headwaters') c.regionIds = upper
        if ('expectError' in ev && ev.expectError) {
          expect(() => applyCommand(w, changes)).toThrow(ev.expectError)
          results.noSeqForRejected = w.seq === 2
          continue
        }
        const before = canonicalState(w),
          next = applyCommand(w, changes)
        results.noChangeFromPreview = before === canonicalState(w)
        w = next
        if (w.seq === 1) branch = w
      }
      if (mode === 2) {
        play(Math.max(w.day, Math.floor(row.until / 2)))
        w = round(w)
      }
      play(row.until)
      invariant(w)
      expect(w.day).toBe(row.until)
      const digest = canonicalState(w),
        log = JSON.stringify(w.events.map((e) => [e.id, e.day, e.type]))
      if (!mode) {
        reference = digest
        events = log
      } else {
        expect(digest).toEqual(reference)
        expect(log).toEqual(events)
      }
      const grants = w.events.filter((e) => e.type === 'automatic' && e.op === 'finance')
      Object.assign(results, {
        headwatersRainDrops: rain,
        baselineUnchanged: canonicalState(base) === root,
        sameAfterRoundtrip: reference === digest,
        positiveShipmentFirstMonth: paid,
        noSeaThroughPortAt60To390: closed === 12,
        noNegativeStocks: w.cities.every((s) => Object.values(s.stock).every((n) => n >= 0)),
        showReason: why,
        noNewWars: !w.first.war,
        noNewTech: !w.first.tech,
        fork30_1ExcludesSecond: branch?.rules.researchRate === 1 && !branch.rules.warAllowed,
        welfareNotDoubleSpent: secure,
        robotUseRequiresPower: robots,
        noCashCreated: w.external === 0,
        sameWorkerAndCore: reference === digest,
        exactlyOneInjectionOn30:
          grants.length === 1 && grants[0]?.day === 30 && grants[0]?.deltaMills === 1000,
        noReplayDoubleRun: w.external === 1000,
        counterSurvivesSave: w.auto[0]?.count === 1,
      })
      for (const k of row.assert) expect(results[k], k + ' ' + mode).toBe(true)
    }
    console.log(row.id, reference)
  })
test('短基准 12 个标准种子与四个剧场各 10 年', () => {
  for (let i = 0; i < 16; i++) {
    const w =
      i < 12
        ? createWorld('dawn', { seed: 20261226 + i })
        : createWorld(['dawn', 'river', 'strait', 'machine'][i - 12]!)
    advance(w, 3600)
    invariant(w)
    expect(w.day).toBe(3600)
    expect(w.extinct).toBeFalsy()
    if (w.preset === 'river') expect(w.first.state.day).toBeLessThanOrEqual(1800)
    console.log(w.preset, w.seed, w.months.at(-1)?.pop, canonicalState(w))
  }
}, 240000)
