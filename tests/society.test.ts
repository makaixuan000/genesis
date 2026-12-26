import { describe, it, expect, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { bookFor } from '../src/archive/library'
import Museum from '../src/ui/Museum'
import Society from '../src/ui/Society'
import { csvCell, historyCsv, landmarks, readValue, reduceSeries } from '../src/ui/museumData'
import { createWorld, advance, invariant, population, applyCommand } from '../src/sim/core'
import { tech } from '../src/sim/config'
import { cashTotal } from '../src/sim/economy'
import { cleanup, federation, societyQuarter, societyYear, socialCommand } from '../src/sim/society'
import { cultures, election, personsDay, succeed, topUp } from '../src/sim/social/people'
import { advanceSpace, grant, modifiers, needed, researchQuarter } from '../src/sim/social/research'
import { council, foundation, regime } from '../src/sim/social/politics'
import { pair, towns } from '../src/sim/social/common'
import { pact, peaceAll } from '../src/sim/social/war'
import { alive, type Row, type World } from '../src/sim/state'
vi.mock('../src/store', () => ({
  download: vi.fn(),
  line: (book: Row) => book.lines[0],
  num: (n: number) => String(n),
}))
const worlds = new Map<string, World>()
function start(s = 'river') {
  if (!worlds.has(s)) worlds.set(s, createWorld(s))
  return structuredClone(worlds.get(s)!)
}
function verifyCities(w: World) {
  invariant(w)
  const capitals = new Set()
  for (const p of w.polities.filter(alive)) {
    expect(w.cities[p.capital - 1]?.polity).toBe(p.id)
    expect(capitals.has(p.capital)).toBe(false)
    capitals.add(p.capital)
    expect(w.people[p.leader - 1]?.polity).toBe(p.id)
  }
  for (const c of w.cities)
    if (c.n) {
      expect(w.regions[c.region - 1]!.polity).toBe(c.polity)
      expect(Object.values<number>(c.cultures).reduce((a, b) => a + b, 0)).toBe(c.n)
      expect(Object.values<number>(c.faiths).reduce((a, b) => a + b, 0)).toBe(c.n)
    }
}
describe('S01 · 国家形成与主权', () => {
  it('农业前置缺一不可，实际河湾由采集转向农业定居并自主建国', () => {
    const w = start(),
      p = w.polities[0]!
    expect(w.first.state).toBeUndefined()
    advance(w, 360)
    expect(p.kind).toBe('band')
    expect(p.gaps).toContain('尚未掌握农业')
    advance(w, 1800)
    expect(p.kind).toBe('state')
    expect(p.tech).toContain('agriculture')
    expect(w.cities[0]!.farm).toBeGreaterThan(0)
    expect(w.first.state.day).toBeGreaterThanOrEqual(360)
    expect(w.first.state.day).toBeLessThanOrEqual(1800)
    verifyCities(w)
  })
  it('同意的两个小部落结盟后仍保留身份、人口、资产与继承记录', () => {
    const w = start('dawn'),
      a = w.polities[0]!,
      b = w.polities[1]!,
      money = cashTotal(w),
      n = population(w)
    const r = pair(w, 1, 2)!
    Object.assign(r, { rho: 0.82, near: 4, acceptA: true, acceptB: true })
    societyYear(w)
    cleanup(w)
    expect(a.successors[0]).toBe(b.successors[0])
    const fed = w.polities[a.successors[0] - 1]!
    expect(fed.parents).toEqual([1, 2])
    expect(cashTotal(w)).toBe(money)
    expect(population(w)).toBe(n)
    expect(towns(w, fed).map((c) => c.culture)).toEqual([1, 2])
    verifyCities(w)
  })
  it('独立、迁都、被合并与解散都转移公共资产与债务', () => {
    const w = start('strait'),
      p = w.polities[0]!,
      city = w.cities[0]!,
      money = cashTotal(w)
    p.bonds = [{ city: 1, group: city.groups[0]!.id, amount: 7001, due: 720, late: 0 }]
    p.debt = 7001
    const z = applyCommand(w, [{ op: 'split', polity: 1, regions: [city.region] }])
    expect(z.polities[0]!.capital).not.toBe(1)
    expect(z.polities[4]!.debt).toBe(2334)
    expect(z.polities.reduce((a, p) => a + p.debt, 0)).toBe(7001)
    expect(cashTotal(z)).toBe(money)
    verifyCities(z)
    const merged = applyCommand(z, [{ op: 'merge', polity: 5, into: 1 }])
    expect(merged.polities[0]!.debt).toBe(7001)
    expect(merged.polities[4]!.successors).toContain(1)
    const separated = applyCommand(merged, [{ op: 'dissolve', polity: 1, disposition: 'autonomy' }])
    expect(separated.polities.filter(alive).length).toBe(6)
    expect(cashTotal(separated)).toBe(money)
    verifyCities(separated)
  })
})
describe('S02 · 政体、选举及领导人', () => {
  it('十种制度均能议事、继任，且权重实际改变支持率', () => {
    const weighted = new Set<number>()
    for (const system of [
      'band',
      'bonded',
      'crown',
      'charter',
      'parliament',
      'republic',
      'junta',
      'temple',
      'common',
      'councilAI',
    ]) {
      const w = start('machine'),
        p = w.polities[0]!,
        cities = towns(w, p)
      p.system = 'band'
      p.kind = 'band'
      p.powerMonths = 12
      p.faith = 1
      for (const s of cities) {
        s.faith = 1
        s.army = Math.floor(s.n * 0.02)
      }
      regime(w, p, system, true)
      const initial = cashTotal(w),
        leader = p.leader
      council(w, p, cities)
      expect(p.lastCouncil.interests.reduce((n: number, r: Row) => n + r.share, 0)).toBeCloseTo(1, 4)
      weighted.add(p.lastCouncil.support)
      const heir = p.heir
      succeed(w, p, '继承')
      expect(p.leader).not.toBe(leader)
      if (['charter', 'crown'].includes(system)) expect(p.leader).toBe(heir)
      expect(cashTotal(w)).toBe(initial)
    }
    expect(weighted.size).toBeGreaterThanOrEqual(5)
  })
  it('低支持倒阁，总统连任上限，断电两季文官代理', () => {
    const w = start('machine'),
      p = w.polities[0]!
    w.day = 360
    const previous = p.leader
    election(w, p, 0.2)
    expect(p.leader).not.toBe(previous)
    regime(w, p, 'republic')
    const leader = p.leader
    w.day += 4 * 360
    election(w, p, 0.9)
    expect(p.leader).toBe(leader)
    w.day += 4 * 360
    election(w, p, 0.9)
    expect(p.leader).not.toBe(leader)
    expect(() => regime(w, p, 'councilAI')).toThrow(/供电/)
    p.powerMonths = 6
    regime(w, p, 'councilAI')
    p.unpowered = 6
    p.powerMonths = 0
    council(w, p, towns(w, p))
    expect(p.proxy).toBe(true)
  })
  it('转制要求技术，政策锁覆盖内政调整，军方接管后债务连续', () => {
    const w = start(),
      p = w.polities[0]!
    expect(() => regime(w, p, 'charter')).toThrow(/技术/)
    regime(w, p, 'charter', true)
    expect(p.tech).toContain('civic')
    p.debt = 2700
    const general = p.general
    regime(w, p, 'junta')
    expect(p.leader).toBe(general)
    expect(p.debt).toBe(2700)
    w.effects.push({ op: 'policy', polity: 1, set: { militaryShare: 0.15 } })
    council(w, p, towns(w, p))
    expect(p.policy.militaryShare).toBe(0.15)
  })
})
describe('S03 · 外交与战争', () => {
  it('同季双方同意防约，毁约扣关系，防御援助不递归', () => {
    const w = start(),
      a = w.polities[0]!,
      b = w.polities[1]!,
      c = w.polities[2]!
    const r = pair(w, 1, 2)!
    Object.assign(r, { rho: 0.95, trade: true, tradeUntil: 1000 })
    a.war = b.war = true
    societyQuarter(w)
    expect(r.alliance).toBe(true)
    const old = r.rho
    pact(w, a, b, 'cancel')
    expect(r.rho).toBeCloseTo(old - 0.4)
    a.war = b.war = false
    pact(w, b, c, 'alliance')
    pact(w, c, w.polities[3]!, 'alliance')
    pact(w, a, b, 'war')
    expect(w.wars.length).toBeLessThanOrEqual(2)
    expect(w.wars.filter((war) => war.aid).length).toBeLessThanOrEqual(1)
    peaceAll(w)
    expect(w.activeWars).toEqual([])
    expect(w.cities.every((c) => !c.army && !c.blockade)).toBe(true)
    expect(() => pact(w, a, b, 'war')).toThrow(/停战/)
  })
  it('越海战必须具备实际船舶与通路，战斗损失等于人口净减，停战遣返', () => {
    const w = start('strait'),
      a = w.polities[0]!,
      b = w.polities[2]!
    for (const c of towns(w, a)) c.stock.ships = 0
    expect(() => pact(w, a, b, 'war')).toThrow(/船舶/)
    w.cities[0]!.stock.ships = 10000
    pact(w, a, b, 'war')
    expect(w.wars[0]!.sea).toBe(true)
    const initial = population(w)
    advance(w, 150)
    expect(w.warDead).toBeGreaterThan(0)
    expect(initial - population(w)).toBe(w.warDead)
    expect(w.wars[0]!.lossA + w.wars[0]!.lossB).toBe(w.warDead)
    const stopped = applyCommand(w, [{ op: 'world', set: { warAllowed: false } }])
    expect(stopped.activeWars.length).toBe(0)
    expect(stopped.cities.every((c) => !c.war && !c.blockade)).toBe(true)
    verifyCities(stopped)
  })
  it('真实交战的优势推进占领，结算后按目标移交，首府保持有效', () => {
    const w = start(),
      a = w.polities[0]!,
      b = w.polities[1]!
    grant(w, a, 'factory', true)
    const reserves = applyCommand(w, [
      { op: 'people', settlement: 1, delta: 6000, cargo: { food: 20000000, tools: 100000 } },
    ])
    const unsupported = applyCommand(reserves, [{ op: 'pact', a: 1, b: 2, kind: 'war' }])
    advance(unsupported, 90)
    expect(unsupported.wars[0]!.supplyA).toBe(0)
    expect(unsupported.wars[0]!.occupied).toBe(false)
    const larger = applyCommand(reserves, [{ op: 'stock', settlement: 1, good: 'arms', qty: 100000 }])
    socialCommand(larger, { op: 'pact', a: 1, b: 2, kind: 'war' })
    advance(larger, 270)
    expect(larger.first.occupation, JSON.stringify(larger.wars[0])).toBeTruthy()
    expect(larger.cities[1]!.polity).toBe(1)
    expect(larger.polities[1]!.dead).toBeGreaterThan(0)
    verifyCities(larger)
  })
})
describe('S04 · 技术与项目', () => {
  it('六十技术分别检查 AND 前置与重授，增益不重复', () => {
    const w = start('dawn')
    for (const t of tech.nodes) {
      const p = structuredClone(w.polities[0]!)
      if (t.requires.length) expect(() => grant(w, p, t.id)).toThrow(/前置/)
      const ids = needed(p, t.id)
      grant(w, p, t.id, true)
      expect(p.tech).toEqual(ids)
      expect(p.mod).toEqual(modifiers(ids))
      expect(grant(w, p, t.id, true)).toEqual([])
      expect(p.mod).toEqual(modifiers([...ids, ...ids]))
      expect(t.requires.every((id) => p.tech.includes(id))).toBe(true)
    }
  })
  it('接触传播限 90%，同季不级联；科技为零时本地不发明', () => {
    const w = start(),
      a = w.polities[0]!,
      b = w.polities[1]!,
      c = w.polities[2]!
    grant(w, a, 'agriculture')
    b.progress.agriculture = 385
    w.rules.diffusion = 10
    pair(w, 1, 2)!.contact = 2
    pair(w, 2, 3)!.contact = 2
    researchQuarter(w)
    expect(b.progress.agriculture).toBe(387)
    expect(b.spread.agriculture.source).toBe(1)
    expect(c.spread.agriculture).toBeUndefined()
    w.rules.diffusion = 0
    w.rules.researchRate = 0
    advance(w, 360)
    expect(b.tech).not.toContain('agriculture')
  })
  it('无件不入轨，供电或经费中断不远航，每批组件和货品均扣实库', () => {
    const w = start('machine'),
      p = w.polities[0]!,
      c = w.cities[0]!
    grant(w, p, 'deepSpace', true)
    advanceSpace(w, p, [c])
    expect(p.project.orbit).toBe(0)
    c.stock.orbital = 132000
    for (let i = 0; i < 12; i++) advanceSpace(w, p, [c])
    expect(w.first.orbit).toBeTruthy()
    c.educationPaid = 10000
    c.stock.power = 0
    advanceSpace(w, p, [c])
    expect(p.project.voyage).toBe(0)
    const food = c.stock.food!
    c.stock.power = 120000
    for (let i = 0; i < 24; i++) advanceSpace(w, p, [c])
    expect(p.project.voyages).toBe(1)
    expect(c.stock.orbital).toBe(0)
    expect(c.stock.power).toBe(0)
    expect(food - c.stock.food!).toBe(240000)
    expect(w.first.voyage).toBeTruthy()
  })
})
describe('S05 · 混居、传播与传记', () => {
  it('隔离百年分化，五十年双语融合，信仰建立传播，人数不变', () => {
    const w = start(),
      p = w.polities[0]!,
      c = w.cities[0]!
    grant(w, p, 'hearth')
    c.isolation = 99
    cultures(w, p, [c], [])
    expect(w.cultures[c.culture - 1]!.parents).toEqual([1])
    const id = c.culture
    c.cultures = { [id]: 500, 2: 300 }
    c.second = 2
    c.bilingual = 49
    cultures(w, p, [c], [])
    expect(w.cultures[c.culture - 1]!.parents).toEqual([id, 2])
    cultures(w, p, [c], [])
    expect(c.faiths[c.localFaith]).toBeGreaterThan(0)
    expect(c.faiths[c.localFaith]).toBeLessThanOrEqual(8)
    verifyCities(w)
  })
  it('任命、离世、继承和家系在同日均有可追溯事件', () => {
    const w = start('strait'),
      p = w.polities[0]!
    const king = w.people[p.leader - 1]!,
      heir = p.heir
    w.day = 10
    king.limitDay = w.day
    w.nextDeath = w.day
    personsDay(w)
    expect(p.leader).toBe(heir)
    expect(king.terms[0].end).toBe(w.day)
    expect(king.events.map((id: number) => w.events[id - 1]!.type)).toEqual([
      'appointment',
      'death',
      'succession',
    ])
    expect(w.people[p.leader - 1]!.family).toBe(king.family)
    verifyCities(w)
  })
})
describe('年鉴与政体面板', () => {
  it('国家、聚落与全球按同一时点取数，缺失项保持空值', () => {
    const w = start('strait')
    advance(w, 360)
    const report = w.years[0]!
    const total = w.polities.reduce((sum, p) => sum + readValue(report, 'polity', p.id, 'pop')!, 0)
    expect(total).toBe(population(w))
    expect(readValue(report, 'world', 0, 'pop')).toBe(total)
    expect(readValue(report, 'city', 1, 'gdp')).toBeCloseTo(w.cities[0]!.yearGdp)
    expect(readValue(report, 'city', 10000, 'pop')).toBeNull()
    const items = landmarks(w, w.events)
    expect(items.find((e) => e.name === '首个国家')?.day).toBe(0)
    expect(items.find((e) => e.name === '第一艘深空船')?.day).toBeUndefined()
  })
  it('X02 · CSV 包含口径、缺失值、中文与安全转义，极值与缺口保留', () => {
    const w = start()
    const series = [
      {
        name: '=雨量,"南岸"',
        points: [
          [30, -5],
          [60, null],
        ] as [number, number | null][],
      },
    ]
    const text = historyCsv(w, series, 'migration', false, '主线', '1.0.0')
    expect(text).toContain('月末')
    expect(text).toContain('缺失')
    expect(text).toContain('-5')
    expect(text).toContain("'=雨量," + '""南岸""')
    expect(csvCell(' @实例')).toContain("' @实例")
    expect(csvCell('两\n行')).toContain('两\n行')
    const values: [number, number | null][] = Array.from({ length: 2000 }, (_, i) => [
      i,
      i === 19 ? null : i === 777 ? 20000 : i === 890 ? -200 : 3,
    ])
    const curve = reduceSeries([{ name: '粮', points: values }])[0]!
    expect(curve.points).toContainEqual([777, 20000])
    expect(curve.points).toContainEqual([890, -200])
    expect(curve.points).toContainEqual([19, null])
    expect(curve.points.length).toBeLessThan(400)
  })
  it('按真实首局渲染六页政体、人名传记和馆藏，无未定义值', () => {
    const w = start()
    advance(w, 720)
    const p = w.polities[0]!,
      go = vi.fn(),
      person = w.people[p.leader - 1]!
    for (const tab of ['概览', '人口', '财政与产业', '科技', '外交与军事', '政治与领袖']) {
      const html = renderToStaticMarkup(createElement(Society, { w, p, go, tab }))
      expect(html.length).toBeGreaterThan(160)
      expect(html).not.toMatch(/NaN|undefined|Infinity/)
    }
    const bio = renderToStaticMarkup(createElement(Society, { w, p, person, go, tab: '概览' }))
    expect(bio).toContain(person.name)
    const html = renderToStaticMarkup(
      createElement(Museum, { w, go, seek: vi.fn(), send: vi.fn(), book: bookFor(w) }),
    )
    expect(html).toContain('首个国家')
    expect(html).toContain(w.first.state.nameAtTime)
  })
})
