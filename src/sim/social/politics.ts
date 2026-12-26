import { clip, fixed, locked, type World, type Polity, type Settlement, type Row } from '../state'
import { mean, placeBase, population, skill, socialEvent, systems, towns, unique } from './common'
import { election, participant, succeed, topUp } from './people'
import { grant } from './research'

const prerequisite: Record<string, string> = {
  bonded: 'agriculture',
  charter: 'civic',
  parliament: 'civic',
  republic: 'civic',
  common: 'union',
  councilAI: 'ai',
}
const votes: Record<string, Record<string, number>> = {
  bonded: { 业主: 3, 工匠: 0.35 },
  crown: { 业主: 2, 军队: 2 },
  junta: { 军队: 4 },
  temple: { 教团: 4 },
  common: { 工匠: 2, 农牧: 2 },
}
function groups(p: Polity, cities: Settlement[]) {
  const base: Record<string, number> = { 农牧: 0, 工匠: 0, 商贸: 0, 军队: 0, 学者: 0, 业主: 0, 教团: 0 }
  let paid = 0,
    army = 0,
    receipts = 0
  for (const c of cities) {
    const cult = c.faith ? Math.floor(c.n * 0.02) : 0
    const armed = Math.min(c.n, c.army || 0)
    const workers = 1 - (cult + armed) / c.n
    base.教团! += cult
    base.军队! += armed
    army += armed
    paid += c.soldierPay || 0
    for (const g of c.groups) {
      const name = Object.hasOwn(base, g.role) ? g.role : '农牧'
      base[name]! += g.n * workers
      if (name === '业主') receipts += g.dividend || 0
    }
  }
  const food = mean(cities, 'coverage'),
    job = 1 - mean(cities, 'unemployment')
  const current: Record<string, number> = {
    农牧: 0.8 * food + 0.2 * (1 - p.policy.taxRate),
    工匠: 0.65 * job + 0.35 * clip(food / 2 + p.policy.welfareShare),
    商贸: p.policy.tradeOpen ? 1 - p.policy.tariffRate : 0,
    军队: clip(paid / Math.max(1, army * 1000)),
    学者: p.edIndex || 0,
    业主: clip(0.5 * (1 - p.policy.taxRate) + (0.5 * receipts) / Math.max(1, base.业主! * 500)),
    教团: p.policy.tolerance,
  }
  const recent: Record<string, number>[] = p.satisfaction
  recent.push(current)
  if (recent.length > 4) recent.shift()
  const interests: Row[] = []
  let total = 0
  for (const name in base) {
    if (!base[name]) continue
    const weight = votes[p.system]?.[name] || 1
    const satisfaction = fixed(recent.reduce((s, m) => s + m[name]!, 0) / recent.length)
    total += weight * base[name]!
    interests.push({ name, n: fixed(base[name]!), weight, satisfaction })
  }
  let support = 0
  for (const group of interests) {
    group.share = fixed((group.n * group.weight) / total)
    support += group.satisfaction * group.share
  }
  if (p.system === 'councilAI')
    support =
      0.4 * food +
      0.35 * job +
      0.25 * clip(cities.reduce((s, c) => s + c.capacity, 0) / Math.max(1, population(cities) * 1.25))
  return { interests, support: fixed(clip(support)), food, job }
}
export function regime(w: World, p: Polity, system: string, addTech = false, why = '玩家转制') {
  if (!Object.hasOwn(systems, system)) throw new Error('未知政治制度')
  if (p.system === system) return
  if (system === 'band') throw new Error('须先解散国家，各地重组为自治部落')
  const required = prerequisite[system]
  if (required && !p.tech.includes(required)) {
    if (!addTech) throw new Error('转制缺少前置技术 · ' + required)
    grant(w, p, required, true, '转制补授')
  }
  if (system === 'councilAI' && !(p.powerMonths >= 6)) throw new Error('算法议会需要至少连续六个月供电')
  if (system === 'temple' && !p.faith) throw new Error('尚未形成主流信仰')
  const previous = p.system
  if (!['crown', 'charter'].includes(system)) {
    const dynasty = p.dynasties?.at(-1)
    if (dynasty && dynasty.end == null) dynasty.end = w.day
  } else if (!['crown', 'charter'].includes(previous) && p.leader) {
    p.dynasties ??= []
    p.dynasties.push({ family: w.people[p.leader - 1]!.family, start: w.day, leader: p.leader })
  }
  if (p.kind === 'band') {
    const oldName = p.name
    p.kind = 'state'
    p.stateDay = w.day
    p.former.push(oldName)
    p.name = unique(w, placeBase(oldName) + (system === 'crown' ? '国' : '邦'))
    socialEvent(w, p, 'state', why, { before: oldName, after: p.name, severity: 3, person: p.leader })
  }
  p.system = system
  p.regimeDay = w.day
  p.termStart = w.day
  p.terms = 1
  p.crisis = 0
  if (!locked(w, p.id, 'ownership')) {
    if (system === 'common') p.policy.ownership = 'public'
    else if (previous === 'common' || previous === 'band') p.policy.ownership = 'private'
  }
  const event = socialEvent(w, p, 'regime', why + ' · ' + systems[previous] + '转为' + systems[system], {
    before: systems[previous],
    after: systems[system],
    system,
    person: p.leader,
    severity: 2,
  })
  participant(w, p.leader, event)
  if (system === 'junta' && p.general) succeed(w, p, '军方接管')
  topUp(w, p, towns(w, p))
}
function administration(w: World, p: Polity, cities: Settlement[]) {
  let strain = 0
  for (const c of cities) {
    const distance =
      (w.capitalDistance?.[c.id] ?? Infinity) /
      (60 * (1 + p.mod.administration!) * (1 + 0.2 * skill(w, p, 'administration')))
    const pressure = c.id === p.capital ? 0 : clip(distance)
    const exclusion = (1 - (c.cultures[p.culture] || 0) / c.n) * (1 - p.policy.tolerance)
    c.discontent = fixed(
      clip(
        0.4 * c.unrest +
          0.18 * exclusion +
          0.17 * pressure +
          0.15 * Number(!!c.war) +
          0.1 * p.policy.taxRate -
          0.12 * (c.autonomy || 0),
      ),
    )
    c.protestQuarters = c.discontent >= 0.62 ? (c.protestQuarters || 0) + 1 : 0
    c.defection = c.discontent >= 0.72 ? (c.defection || 0) + 1 : 0
    strain += pressure * c.n
    if (c.protestQuarters === 4)
      socialEvent(w, p, 'protest', '地方不满连续四季高于 62%', {
        settlement: c.id,
        before: 0.62,
        after: c.discontent,
      })
    if (c.defection === 8 && c.id !== p.capital)
      socialEvent(w, p, 'autonomy', '地方不满连续八季高于 72%，要求自治', {
        settlement: c.id,
        before: 0.72,
        after: c.discontent,
      })
    if (c.defection >= 8 && c.id !== p.capital) c.refusals = (c.refusals || 0) + 1
    else c.refusals = 0
  }
  p.overload = fixed(strain / Math.max(1, population(cities)))
}
function constitutionalChoice(p: Polity, interests: Row[]) {
  const candidates = [{ system: 'crown', score: 0.39 }]
  const influence = (name: string) => interests.find((g) => g.name === name)?.share || 0
  if (p.faith) candidates.push({ system: 'temple', score: 0.36 + influence('教团') * 2 })
  if (p.tech.includes('agriculture'))
    candidates.push({ system: 'bonded', score: 0.14 + influence('业主') * 3 })
  if (p.tech.includes('civic')) {
    candidates.push({ system: 'charter', score: 0.28 + influence('业主') + influence('商贸') })
    candidates.push({ system: 'parliament', score: 0.3 + influence('工匠') + 0.1 * influence('学者') })
    candidates.push({ system: 'republic', score: 0.27 + 0.4 * influence('农牧') })
  }
  if (p.tech.includes('union'))
    candidates.push({ system: 'common', score: 0.23 + influence('工匠') * 0.7 + 0.4 * influence('农牧') })
  if (p.tech.includes('ai') && p.powerMonths >= 6)
    candidates.push({ system: 'councilAI', score: 0.37 + 2 * influence('学者') })
  return candidates.sort((a, b) => b.score - a.score || (a.system < b.system ? -1 : 1))
}
export function council(w: World, p: Polity, cities: Settlement[]) {
  const n = population(cities)
  if (!n) return
  const { interests, support, food, job } = groups(p, cities)
  const happiness = mean(cities, 'happiness')
  const unrest = mean(cities, 'unrest')
  const common = cities.reduce((s, c) => s + (c.cultures[p.culture] || 0), 0) / n
  const displaced = clip(cities.reduce((s, c) => s + (c.displaced || 0), 0) / n)
  const target = clip(
    0.3 + 0.35 * happiness + 0.2 * food + 0.15 * common + p.mod.cohesion! - 0.25 * displaced,
  )
  p.cohesion = fixed(0.9 * p.cohesion + 0.1 * target)
  const legitimate = clip(
    0.55 * support +
      0.25 * happiness +
      0.2 * p.cohesion -
      0.3 * p.policy.corruption -
      0.2 * Number(p.defaultUntil > w.day),
  )
  p.legitimacy = fixed(0.85 * p.legitimacy + 0.15 * legitimate)
  administration(w, p, cities)
  p.crisis = p.legitimacy < 0.3 && unrest > 0.55 ? p.crisis + 1 : 0
  if (p.crisis === 4)
    socialEvent(w, p, 'crisis', '连续四季合法性偏低，出现改革议题', {
      before: 0.3,
      after: p.legitimacy,
      severity: 2,
    })
  if (p.system === 'councilAI' && p.unpowered >= 6 && !p.proxy) {
    p.proxy = true
    socialEvent(w, p, 'regime', '连续两季断电，文官代理', { before: systems.councilAI, after: '文官代理' })
  } else if (p.proxy && p.powerMonths >= 3 && support >= 0.5) {
    p.proxy = false
    socialEvent(w, p, 'regime', '供电恢复，表决通过', { before: '文官代理', after: systems.councilAI })
  }
  const income = p.taxReceipts || 0
  const security = clip(
    (p.war ? 0.12 : 0.64) + (p.policy.militaryShare || 0) + (p.system === 'junta' ? 0.25 : 0),
  )
  const reserves = clip((p.treasury + 3 * income) / Math.max(1, n * 450))
  const affinity = skill(w, p, 'integrity')
  const options: Row[] = []
  const add = (
    id: string,
    name: string,
    s = 0,
    f = 0,
    d = 0,
    b = 0,
    l = 0,
    set: Row = {},
    cost = 0,
    city = 0,
  ) => {
    if (p.cooldown[id] > w.day || cost > p.treasury) return
    if (Object.keys(set).some((k) => locked(w, p.id, k) || set[k] < 0 || set[k] > 1)) return
    const next = { ...p.policy, ...set }
    if (next.educationShare + next.infrastructureShare + next.welfareShare + next.militaryShare > 1.0000001)
      return
    const score = fixed(
      0.38 * clip(support + s) +
        0.27 * clip(food + f) +
        0.18 * clip(security + d) +
        0.12 * clip(reserves + b) +
        0.05 * clip(affinity + l) -
        (id === 'keep' ? 0 : 0.02),
    )
    options.push({ id, name, score, set, cost, city })
  }
  add('keep', '维持现状')
  const policy = p.policy
  const need = 1 - food
  const shortages = cities.some((c) => c.famine || c.coverage < 0.8)
  const local = cities.find((c) => c.refusals)
  const burden = clip(policy.taxRate * 2)
  if (p.kind === 'state') {
    if (p.system !== 'republic' || support > 0.5)
      add('taxUp', '提高税率 2 个百分点', -0.02 - burden * 0.03, 0, 0.015, 0.36 * (1 - reserves), 0, {
        taxRate: fixed(policy.taxRate + 0.02),
      })
    add('taxDown', '降低税率 2 个百分点', 0.12 * burden + 0.05 * unrest, 0.04 * need, 0, -0.09, 0, {
      taxRate: fixed(policy.taxRate - 0.02),
    })
    const share = (a: string, b: string) => ({ [a]: fixed(policy[a] - 0.03), [b]: fixed(policy[b] + 0.03) })
    add(
      'welfare',
      '增加福利预算',
      0.12 * (1 - job),
      0.35 * need,
      -0.04,
      0,
      0.03,
      share('militaryShare', 'welfareShare'),
    )
    add(
      'schools',
      '增加教育预算',
      0.16 * (1 - p.edIndex) * clip(1 - policy.educationShare * 2),
      0,
      -0.03,
      0,
      0.03,
      share('militaryShare', 'educationShare'),
    )
    add(
      'military',
      '动员备战',
      -0.03,
      0,
      p.war ? 0.45 : 0.035,
      0,
      skill(w, p, 'ambition') * 0.2,
      share('educationShare', 'militaryShare'),
    )
    if (local) add('autonomy', '准许地方自治', 0.35 * policy.tolerance, 0, -0.04, 0, 0, {}, 0, local.id)
    const road = cities.find((c) => c.infra < 0.15)
    const harbor = cities.find((c) => !c.port && w.regions[c.region - 1]?.coast)
    if (road)
      add(
        'road',
        '扩建道路',
        0.08 * (1 - road.infra),
        0,
        0.1,
        -0.1,
        0,
        share('educationShare', 'infrastructureShare'),
        0,
        road.id,
      )
    if (harbor && p.tech.includes('sailing') && harbor.stock.timber! >= 10000 && harbor.stock.tools! >= 1000)
      add('port', '修建港口', 0.11, 0.1 * need, 0, -0.08, 0, {}, 20000, harbor.id)
    if (shortages) {
      const cost = Math.min(p.treasury, Math.ceil(n * need * 1000))
      if (cost) add('relief', '拨付储备救济', 0.19, need * 0.8, 0, -0.15, 0.18, {}, cost)
    }
    const candidates = constitutionalChoice(p, interests)
    const alt = candidates.find((x) => x.system !== p.system)
    if (alt && (p.crisis >= 4 || w.day - p.regimeDay >= 8 * 360) && alt.score > 0.52)
      add('reform', '转为' + systems[alt.system], 0.5 * (1 - support) * (alt.score - 0.35), 0, 0, -0.05, 0)
  }
  options.sort(
    (a, b) =>
      b.score - a.score || Number(b.id === 'keep') - Number(a.id === 'keep') || (a.id < b.id ? -1 : 1),
  )
  const winner = options[0]!
  p.lastCouncil = {
    day: w.day,
    support,
    interests,
    food,
    job,
    security,
    reserves,
    options,
    choice: winner.name,
    gap: fixed(winner.score - (options[1]?.score || winner.score)),
    foreign: [],
  }
  if (p.crisis >= 6 && p.kind === 'state') {
    const faction = interests
      .slice()
      .sort((a, b) => b.share * (1 - b.satisfaction) - a.share * (1 - a.satisfaction))[0]!
    const claimant = interests.find((g) => g.name === '军队')
    const takeOver = claimant && claimant.satisfaction < 0.4 && p.system !== 'junta'
    const to = takeOver
      ? 'junta'
      : constitutionalChoice(p, interests).find((x) => x.system !== p.system)?.system
    if (to) regime(w, p, to, false, (takeOver ? '军队' : faction.name) + '发起改制')
    return
  }
  if (winner.id !== 'keep') {
    p.cooldown[winner.id] = w.day + 180
    Object.assign(p.policy, winner.set)
    if (winner.id === 'reform') {
      const choice = constitutionalChoice(p, interests).find((x) => x.system !== p.system)!
      regime(w, p, choice.system, false, '议事通过')
    }
    if (winner.id === 'autonomy') w.cities[winner.city - 1]!.autonomy = 1
    if (winner.id === 'port') {
      const c = w.cities[winner.city - 1]!
      c.port = c.open = true
      c.stock.timber! -= 10000
      c.stock.tools! -= 1000
      p.treasury -= winner.cost
      c.cash += winner.cost
      w.routeDirty = true
    }
    if (winner.id === 'relief') {
      const hungry = cities.filter((c) => c.n > 0).sort((a, b) => a.coverage - b.coverage || a.id - b.id)
      let due = winner.cost
      for (const c of hungry) {
        const families = c.groups.filter((g) => g.n > 0)
        for (const g of families) {
          const pay = Math.min(due, Math.ceil(g.n * (1 - c.coverage) * 1000))
          p.treasury -= pay
          g.cash += pay
          due -= pay
        }
      }
    }
  }
  election(w, p, support)
}
export function foundation(w: World, p: Polity, cities: Settlement[]) {
  const n = population(cities)
  const months = p.studyMonths as [number, number, number][]
  const coverage =
    months.reduce((a, m) => a + m[2], 0) /
    Math.max(
      1,
      months.reduce((a, m) => a + m[1], 0),
    )
  const stores = cities.reduce((a, c) => a + c.stock.food!, 0) / Math.max(1, n * 1000)
  const gaps: string[] = []
  if (n < 600) gaps.push('人口 ' + n + ' / 600')
  if (!p.tech.includes('agriculture')) gaps.push('尚未掌握农业')
  if (months.length < 12 || coverage < 0.95) gaps.push('过去十二个月平均覆盖未满 95%')
  if (stores < 1) gaps.push('口粮库存不足一月')
  if (p.cohesion < 0.55) gaps.push('凝聚力不足 55%')
  if (!cities.some((c) => c.farm > 0)) gaps.push('尚未开垦定居')
  p.gaps = gaps
  if (gaps.length || p.kind !== 'band') return
  const choice = constitutionalChoice(p, p.lastCouncil?.interests || [])[0]!.system
  regime(
    w,
    p,
    choice,
    false,
    '人口 ' +
      n +
      '，口粮覆盖 ' +
      fixed(coverage * 100) +
      '%，库存 ' +
      fixed(stores) +
      ' 月，凝聚 ' +
      fixed(p.cohesion) +
      '，农业定居',
  )
}
export function corruption(w: World, p: Polity) {
  if (locked(w, p.id, 'corruption')) return
  const target = clip(
    0.1 +
      0.25 * (p.overload || 0) +
      0.15 * Number(p.system === 'junta') -
      0.2 * skill(w, p, 'integrity') -
      0.08 * p.mod.administration!,
  )
  p.policy.corruption = fixed(p.policy.corruption + 0.05 * (target - p.policy.corruption))
}
