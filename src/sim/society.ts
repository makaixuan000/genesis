import { alive, clip, fixed, nextId, type World, type Settlement, type Polity, type Row } from './state'
import { initFinance } from './eco/base'
import { splitBonds } from './eco/fiscal'
import {
  byPolity,
  existing,
  pair,
  placeBase,
  population,
  share,
  socialEvent,
  towns,
  unique,
} from './social/common'
import { bindPeople, census, cultures, newCulture, personsDay, reconcileDeaths, topUp } from './social/people'
import { grant, researchMonth, researchQuarter, setupResearch } from './social/research'
import { corruption, council, foundation, regime } from './social/politics'
import { handOver, pact, peaceAll, settleWars, travel } from './social/war'
import { diplomaticChoices, links } from './social/diplomacy'
export { systems, roles } from './social/common'
export { lifespanChanged } from './social/people'
export { advanceSpace } from './social/research'
export { battle } from './social/war'

function make(w: World, c: Settlement, system: string, name: string, culture: number) {
  const id = nextId(w, 'polity')
  const p = {
    id,
    name: unique(w, name),
    kind: system === 'band' ? 'band' : 'state',
    system,
    capital: c.id,
    former: [],
    birth: w.day,
    cohesion: 0.6,
    legitimacy: 0.62,
    crisis: 0,
    leader: 0,
    heir: 0,
    reformer: 0,
    general: 0,
    scholar: 0,
    satisfaction: [],
    cooldown: {},
    culture,
    faith: c.faith || 0,
    war: false,
    policy: {},
    splitAfter: 0,
    regimeDay: w.day,
    terms: 1,
    termStart: w.day,
    dynasties: [],
    successors: [],
  } as unknown as Polity
  w.polities.push(p)
  initFinance(p, 0)
  setupResearch(w, p, -1)
  return p
}
export function initSociety(w: World) {
  w.living = []
  w.activeWars = []
  w.nextDeath = Number.MAX_SAFE_INTEGER
  w.nextPact = Number.MAX_SAFE_INTEGER
  w.warDead = 0
  w.inventions = {}
  const strait = w.preset === 'strait',
    machine = w.preset === 'machine'
  const names = ['岬湾国', '盐岭国', '平沙邦', '照潮公国']
  const systems = machine
    ? ['parliament', 'republic', 'common', 'charter', 'crown', 'parliament', 'republic', 'common']
    : ['crown', 'crown', 'republic', 'charter']
  for (let i = 0; i < w.config.founders; i++) {
    const cities = w.cities.filter((c) => c.polity === i + 1),
      c = cities[0]!
    const system = machine || strait ? systems[i]! : 'band'
    const name = strait ? names[i]! : placeBase(c.name) + (machine ? '邦' : '部落')
    const p = make(w, c, system, name, newCulture(w, c))
    if (strait || machine) {
      p.stateDay = -10000
      setupResearch(w, p, w.config.stage)
    }
    if (system === 'common') p.policy.ownership = 'public'
    if (w.preset === 'river') {
      if (p.id === 1) p.cohesion = 0.8
      setupResearch(w, p, -1, true)
    }
    for (const city of cities) {
      city.culture = p.culture
      city.faith = 0
    }
    w.cultures[p.culture - 1]!.n = population(cities)
    topUp(w, p, cities)
  }
  if (strait) {
    Object.assign(pair(w, 1, 3)!, { trade: true, rho: 0.55, tradeUntil: 1800, contact: 1 })
    w.nextPact = 1801
  }
}
export function foundPolity(w: World, c: Settlement) {
  const p = make(w, c, 'band', placeBase(c.name) + '部落', newCulture(w, c))
  c.polity = p.id
  c.culture = p.culture
  c.faith = 0
  topUp(w, p, [c])
}
function inheritKnowledge(parent: Polity, child: Polity) {
  for (const key of [
    'tech',
    'progress',
    'mod',
    'origins',
    'stage',
    'available',
    'research',
    'points',
    'spread',
    'studyMonths',
  ])
    child[key] = structuredClone(parent[key])
}
function demote(w: World, p: Polity, into?: Polity) {
  peaceAll(w, p.id)
  p.dead = w.day
  if (into) {
    p.successors.push(into.id)
    into.treasury += p.treasury
    p.treasury = 0
    splitBonds(p, into, 1, 1)
  }
  const last = p.dynasties.at(-1)
  if (last && last.end == null) last.end = w.day
  w.relations = w.relations.filter((r) => r.a !== p.id && r.b !== p.id)
  for (const r of w.regions)
    if (r.polity === p.id) {
      r.polity = into?.id || 0
      r.changed = w.day
      r.occupier = 0
    }
  w.routeDirty = true
}
function merge(w: World, source: Polity, into: Polity) {
  if (source === into) throw new Error('不能合并到自身')
  const cities = towns(w, source)
  demote(w, source, into)
  for (const c of cities) handOver(w, c, into)
  for (const id of source.tech)
    if (!into.tech.includes(id) && into.available.includes(id)) {
      const amount = (source.progress[id] || 0) * 0.02
      into.progress[id] = fixed((into.progress[id] || 0) + amount)
    }
  socialEvent(w, into, 'merge', source.name + '并入' + into.name, {
    before: source.name,
    after: into.name,
    source: source.id,
    settlement: source.capital,
    severity: 3,
  })
}
export function federation(w: World, p: Polity, q: Polity) {
  const c = w.cities[p.capital - 1]!
  const league = make(w, c, 'crown', placeBase(p.name) + placeBase(q.name) + '邦联', p.culture)
  inheritKnowledge(p, league)
  league.stateDay = w.day
  league.parents = [p.id, q.id]
  merge(w, p, league)
  merge(w, q, league)
  topUp(w, league, towns(w, league))
  socialEvent(w, league, 'state', '相邻部落连续四季友好，双方通过联合提案', {
    before: p.name + '、' + q.name,
    after: league.name,
    severity: 3,
  })
  return league
}
export function split(w: World, p: Polity, regions: number[], autonomous = false) {
  if (
    !Array.isArray(regions) ||
    !regions.length ||
    !regions.every((id) => Number.isInteger(id) && w.regions[id - 1]?.polity === p.id)
  )
    throw new Error('分离地必须属于同一政体')
  const all = towns(w, p)
  const chosen = all.filter((c) => regions.includes(c.region)).sort((a, b) => b.n - a.n || a.id - b.id)
  if (!chosen.length || chosen.length === all.length) throw new Error('分离双方都需要保有聚落')
  peaceAll(w, p.id)
  const c = chosen[0]!,
    system = autonomous ? 'band' : p.kind === 'state' ? 'crown' : 'band'
  const child = make(w, c, system, placeBase(c.name) + (system === 'band' ? '部落' : '自治领'), c.culture)
  inheritKnowledge(p, child)
  if (child.kind === 'state') child.stateDay = p.stateDay ?? w.day
  child.parents = [p.id]
  p.successors.push(child.id)
  const part = population(chosen),
    total = population(all)
  child.treasury = share(p.treasury, part, total)
  p.treasury -= child.treasury
  splitBonds(p, child, part, total)
  for (const city of chosen) handOver(w, city, child)
  child.splitAfter = p.splitAfter = w.day + 1800
  topUp(w, child, chosen)
  socialEvent(w, p, 'split', autonomous ? '地方组建自治部落' : '领地独立，按人口分配公共财产与债务', {
    before: p.name,
    after: child.name,
    settlement: c.id,
    target: child.id,
    population: part,
    treasury: child.treasury,
    debt: child.debt,
    severity: 3,
  })
  return child
}
function decentralized(w: World, p: Polity) {
  const centers = towns(w, p)
  for (const c of centers.slice(1)) if (c.polity === p.id) split(w, p, [c.region], true)
  const c = centers[0]!
  const replacement = make(w, c, 'band', placeBase(c.name) + '部落', c.culture)
  inheritKnowledge(p, replacement)
  merge(w, p, replacement)
  topUp(w, replacement, [c])
}
export function socialCommand(w: World, c: Row) {
  if (c.op === 'peaceAll') {
    peaceAll(w)
    return
  }
  if (c.op === 'pact') {
    pact(w, existing(w, c.a), existing(w, c.b), c.kind)
    return
  }
  const p = existing(w, c.polity)
  switch (c.op) {
    case 'grant':
      if (c.includeAncestors != null && typeof c.includeAncestors !== 'boolean')
        throw new Error('前置技术选项须为布尔值')
      grant(w, p, c.techId, c.includeAncestors)
      break
    case 'regime':
      if (c.grantPrerequisites != null && typeof c.grantPrerequisites !== 'boolean')
        throw new Error('补授选项须为布尔值')
      regime(w, p, c.system, c.grantPrerequisites)
      break
    case 'split':
      split(w, p, c.regions)
      break
    case 'merge':
      merge(w, p, existing(w, c.into))
      break
    case 'dissolve':
      if (c.disposition === 'autonomy') decentralized(w, p)
      else merge(w, p, existing(w, c.into ?? c.disposition))
      break
    default:
      throw new Error('未知社会指令')
  }
}
export function cleanup(w: World) {
  const cities = byPolity(w)
  for (const p of w.polities)
    if (alive(p)) {
      const loc = cities[p.id - 1]!
      if (!loc.length) {
        const replacement = w.polities[(w.cities[p.capital - 1]?.polity || 0) - 1]
        const into = replacement && replacement !== p && alive(replacement) ? replacement : undefined
        demote(w, p, into)
        socialEvent(w, p, 'collapse', '全部聚落已失去或荒废', {
          before: p.name,
          after: into?.name || '无继承者',
          severity: 3,
        })
        continue
      }
      const capital = w.cities[p.capital - 1]!
      if (!capital?.n || capital.polity !== p.id) {
        const next = loc
          .slice()
          .sort((a, b) => Number(b.coverage > 0.8) - Number(a.coverage > 0.8) || b.n - a.n || a.id - b.id)[0]!
        p.capital = next.id
        socialEvent(w, p, 'capital', '旧都失去，按补给与人口迁都', {
          before: capital?.name || '旧都',
          after: next.name,
          severity: 2,
        })
      }
      p.n = population(loc)
      for (const c of loc) c.army = Math.min(c.army, Math.floor(c.n * (c.war || p.intent ? 0.08 : 0.03)))
    }
  bindPeople(w)
  for (const p of w.polities) if (alive(p) && !p.leader) topUp(w, p, cities[p.id - 1]!)
  if (!w.day || w.day % 360 === 0 || w.seq) census(w)
}
export function societyDay(w: World) {
  personsDay(w)
  travel(w)
}
export function societyMonth(w: World) {
  settleWars(w)
  const groups = byPolity(w)
  for (const p of w.polities) if (alive(p)) researchMonth(w, p, groups[p.id - 1]!)
}
export function societyQuarter(w: World) {
  const groups = byPolity(w)
  links(w, groups)
  for (const p of w.polities) if (alive(p) && groups[p.id - 1]?.length) council(w, p, groups[p.id - 1]!)
  researchQuarter(w, groups)
  diplomaticChoices(w, groups)
}
function rebellion(w: World, p: Polity, loc: Settlement[]) {
  if (p.kind !== 'state' || loc.length < 2 || p.splitAfter > w.day) return
  const eligible = loc.filter(
    (c) => c.id !== p.capital && (c.refusals >= 3 || (c.defection >= 8 && p.legitimacy < 0.18)),
  )
  const frontier = new Set(eligible.map((c) => c.region))
  const clusters: Settlement[][] = []
  for (const c of eligible)
    if (frontier.delete(c.region)) {
      const queue = [c.region]
      for (const id of queue)
        for (const k of w.regions[id - 1]!.neighbors) if (frontier.delete(k)) queue.push(k)
      clusters.push(eligible.filter((t) => queue.includes(t.region)))
    }
  const zone = clusters.sort((a, b) => population(b) - population(a) || a[0]!.id - b[0]!.id)[0]
  if (zone && population(zone) >= population(loc) * 0.05)
    split(
      w,
      p,
      zone.map((c) => c.region),
    )
}
export function societyYear(w: World) {
  for (const c of w.cities) reconcileDeaths(c)
  const groups = byPolity(w)
  for (const p of w.polities.slice())
    if (alive(p)) {
      const cities = groups[p.id - 1]!
      if (!cities.length) continue
      if (p.kind === 'band') foundation(w, p, cities)
      rebellion(w, p, cities)
      const own = cities.filter((c) => c.polity === p.id)
      cultures(
        w,
        p,
        own,
        w.relations.filter((r) => r.a === p.id || r.b === p.id),
      )
      topUp(w, p, own)
      corruption(w, p)
    }
  for (const r of w.relations.slice())
    if (r.near >= 4) {
      const a = w.polities[r.a - 1]!,
        b = w.polities[r.b - 1]!
      if (
        alive(a) &&
        alive(b) &&
        a.kind === 'band' &&
        b.kind === 'band' &&
        population(groups[a.id - 1]!) < 600 &&
        population(groups[b.id - 1]!) < 600 &&
        r.acceptA &&
        r.acceptB
      )
        federation(w, a, b)
    }
}
