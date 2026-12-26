import {
  alive,
  clip,
  fixed,
  nextId,
  rand32,
  type World,
  type Polity,
  type Person,
  type Settlement,
  type Row,
} from '../state'
import {
  countShares,
  major,
  named,
  placeBase,
  population,
  removeLives,
  roles,
  socialEvent,
  towns,
} from './common'

const talents = ['intellect', 'military', 'administration', 'diplomacy', 'ambition', 'integrity']
const successionLength: Record<string, number> = {
  charter: 5,
  parliament: 4,
  republic: 4,
  junta: 5,
  common: 5,
}
export function lifespanChanged(w: World, who: Person) {
  const age = Math.max(18, Math.floor((w.day - who.birth) / 360))
  let end = who.lifespan
  // Per-age hazard; changing the calendar of another person never shifts this draw.
  for (let a = age + 1; a < end; ++a) {
    const t = clip((a / end - 0.42) / 0.58)
    if (rand32(w.seed, 0, 'person', who.id, 'hazard', a) / 4294967296 < 0.001 + 0.19 * t * t * t * t) {
      end = a
      break
    }
  }
  who.limitDay = Math.max(w.day + 1, who.birth + 360 * end)
  w.nextDeath = Math.min(w.nextDeath ?? Number.MAX_SAFE_INTEGER, who.limitDay)
}
export function participant(w: World, id: number, event: number) {
  const who = w.people[id - 1]
  if (who) who.events.push(event)
}
function born(w: World, p: Polity, c: Settlement, role: string): Person {
  const id = nextId(w, 'person')
  const draw = (purpose: string, n = 0) => rand32(w.seed, w.day, 'person', id, purpose, n)
  const lifespan = clip(w.rules.lifespan + (draw('lifespan') % 17) - 8, 30, 150)
  const age = 18 + (draw('age') % Math.min(lifespan - 18, role === 'heir' ? 8 : 24))
  const name = named(w, id)
  const who: Person = {
    id,
    name,
    polity: p.id,
    birth: w.day - age * 360 - (draw('birthday') % 360),
    settlement: c.id,
    role,
    appointed: w.day,
    lifespan,
    events: [],
    terms: [],
    family: id,
  }
  for (const [i, key] of talents.entries()) who[key] = draw('talent', i) % 101
  if (role === 'heir' && p.leader) {
    const parent = w.people[p.leader - 1]!
    who.family = parent.family
    if (parent.birth <= who.birth - 16 * 360) {
      who.parent = parent.id
      who.name = parent.name[0] + who.name.slice(1)
    }
  }
  if ((w.living as number[]).some((id) => w.people[id - 1]!.name === who.name)) who.name += '·' + id
  w.people.push(who)
  w.living.push(id)
  lifespanChanged(w, who)
  return who
}
function leave(w: World, who: Person) {
  const p = w.polities[who.polity - 1]
  if (p && p[who.role] === who.id) p[who.role] = 0
  const last = who.terms.at(-1)
  if (last && last.end == null) last.end = w.day
  who.role = 'retired'
}
function take(w: World, p: Polity, who: Person, role: string, why: string, previous = 0) {
  if (who.terms.length) leave(w, who)
  const incumbent = w.people[p[role] - 1]
  if (incumbent && incumbent !== who) leave(w, incumbent)
  who.role = role
  who.appointed = w.day
  who.polity = p.id
  p[role] = who.id
  const previousName = w.people[previous - 1]?.name || '空缺'
  const event = socialEvent(
    w,
    p,
    role === 'leader' && previous ? 'succession' : 'appointment',
    why + ' · ' + who.name + '出任' + roles[role],
    {
      person: who.id,
      settlement: who.settlement,
      before: previousName,
      after: who.name,
      previous,
      role,
      severity: role === 'leader' ? 2 : 1,
    },
  )
  who.events.push(event)
  who.terms.push({ role, polity: p.id, start: w.day, event })
  if (previous) participant(w, previous, event)
  if (role === 'leader') {
    if (['crown', 'charter'].includes(p.system)) {
      p.dynasties ??= []
      const last = p.dynasties.at(-1)
      if (!last || last.family !== who.family || last.end != null) {
        if (last && last.end == null) last.end = w.day
        p.dynasties.push({ family: who.family, start: w.day, leader: who.id })
      }
    }
    p.terms = 1
    p.termStart = w.day
  }
}
function ranking(w: World, p: Polity, who: Person) {
  return (
    0.32 * who.administration +
    0.18 * who.diplomacy +
    0.17 * who.integrity +
    0.13 * Math.min(100, (w.day - who.appointed) / 72) +
    0.1 * who.intellect +
    0.1 * (p.system === 'junta' ? who.military : 100 - who.ambition) +
    (p.system === 'junta' && who.role === 'general' ? 35 : 0)
  )
}
export function succeed(w: World, p: Polity, why: string, previous = p.leader) {
  const capital = w.cities[p.capital - 1]
  if (!capital || !capital.n) return
  const royal = ['crown', 'charter'].includes(p.system)
  let who = royal && p.heir ? w.people[p.heir - 1] : undefined
  if (!who || !alive(who) || who.polity !== p.id || who.id === previous) {
    who = ['general', 'scholar', 'reformer', 'heir']
      .map((role) => w.people[p[role] - 1])
      .filter((x): x is Person => !!x && alive(x) && x.polity === p.id && x.id !== previous)
      .sort((a, b) => ranking(w, p, b) - ranking(w, p, a) || a.id - b.id)[0]
  }
  if (!who) {
    if (capital.n <= 1 && p.leader) return
    who = born(w, p, capital, 'leader')
  }
  take(w, p, who, 'leader', why, previous)
}
export function topUp(w: World, p: Polity, cities: Settlement[]) {
  if (!alive(p) || !cities.length) return
  const capital = w.cities[p.capital - 1]
  if (!capital?.n || capital.polity !== p.id) return
  const n = population(cities)
  const jobs = ['leader']
  if (n >= 50) jobs.push('scholar')
  if (n >= 500 && p.kind === 'state') jobs.push('general')
  if (p.system === 'crown' || p.system === 'charter') jobs.push('heir')
  if (n >= 600 && p.kind === 'state') jobs.push('reformer')
  let count: number | undefined
  for (const role of jobs) {
    const incumbent = w.people[p[role] - 1]
    if (incumbent && alive(incumbent) && incumbent.polity === p.id && incumbent.role === role) continue
    count ??= (w.living as number[]).filter((id) => w.people[id - 1]!.settlement === capital.id).length
    if (count >= Math.max(1, Math.floor(capital.n * 0.5))) break
    const who = born(w, p, capital, role)
    take(w, p, who, role, w.day === 0 ? '初任' : '补位')
    count++
  }
}
function retire(w: World, who: Person, reason: string, extra = false) {
  if (!alive(who)) return
  const p = w.polities[who.polity - 1]!
  const role = who.role
  leave(w, who)
  who.lastRole = role
  who.dead = w.day
  const event = socialEvent(w, p, 'death', who.name + reason, {
    settlement: who.settlement,
    person: who.id,
    before: roles[role] || '居民',
    after: Math.floor((w.day - who.birth) / 360),
    extra,
    severity: role === 'leader' ? 2 : 1,
  })
  who.events.push(event)
  if (role === 'leader' && alive(p)) succeed(w, p, '原首领离世', who.id)
}
export function personsDay(w: World) {
  if (w.day < w.nextDeath) return
  w.nextDeath = Number.MAX_SAFE_INTEGER
  for (const id of w.living as number[]) {
    const who = w.people[id - 1]!
    if (!alive(who)) continue
    if (w.day < who.limitDay) {
      w.nextDeath = Math.min(w.nextDeath, who.limitDay)
      continue
    }
    const c = w.cities[who.settlement - 1]
    if (c && c.n > 0) {
      c.namedLoss = (c.namedLoss || 0) + 1
    }
    retire(w, who, '寿终')
  }
  w.living = w.living.filter((id: number) => alive(w.people[id - 1]!))
}
export function reconcileDeaths(c: Settlement) {
  // Annual mortality already counts named adults. Only excess deaths reduce
  // the population again, never spending one mortality slot twice.
  c.extraDeaths = removeLives(c, Math.max(0, (c.namedLoss || 0) - (c.deaths || 0)))
  c.namedLoss = 0
}
export function bindPeople(w: World) {
  const counts = new Map<number, number>()
  for (const id of w.living as number[]) {
    const who = w.people[id - 1]!
    if (!alive(who)) continue
    const c = w.cities[who.settlement - 1]
    const old = w.polities[who.polity - 1]!
    const seat = w.cities[old.capital - 1]
    if (!c?.n || c.polity !== who.polity) {
      leave(w, who)
      if (!c?.n && seat?.n && alive(old)) who.settlement = seat.id
      else if (c?.n) who.polity = c.polity
      else {
        retire(w, who, '随聚落消失')
        continue
      }
    }
    const n = (counts.get(who.settlement) || 0) + 1
    counts.set(who.settlement, n)
    if (n > w.cities[who.settlement - 1]!.n) retire(w, who, '已不在当地人口中')
  }
  w.living = w.living.filter((id: number) => alive(w.people[id - 1]!))
}
export function election(w: World, p: Polity, support: number) {
  const term = successionLength[p.system]
  if (!term || !p.leader) return
  const elapsed = w.day - p.termStart
  const dissolved = p.system === 'parliament' && support < 0.32 && elapsed >= 360
  if (!dissolved && elapsed < term * 360) return
  const old = p.leader
  const leader = w.people[old - 1]!
  const loses =
    dissolved || (p.system === 'republic' && p.terms >= 2) || (support < 0.47 && p.system !== 'charter')
  if (loses) succeed(w, p, dissolved ? '倒阁改选' : '届满改选')
  else {
    p.termStart = w.day
    p.terms++
  }
  p.lastElection = { day: w.day, support, before: old, after: p.leader }
  const event = socialEvent(
    w,
    p,
    'election',
    p.system === 'charter' ? '议会改选，王室保留' : loses ? '改选产生新领袖' : '通过信任表决',
    {
      person: p.leader,
      before: leader.name,
      after: w.people[p.leader - 1]!.name,
      support,
    },
  )
  participant(w, p.leader, event)
}
export function newCulture(w: World, c: Settlement, parents: number[] = []) {
  const id = nextId(w, 'culture')
  const root = placeBase(c.name)
  const culture = {
    id,
    parents,
    birth: w.day,
    settlement: c.id,
    name: root + (parents.length > 1 ? '合流' : parents.length ? '新支' : '') + '语系',
    n: c.n,
  }
  if (w.cultures.some((old) => old.name === culture.name)) culture.name += '·' + id
  w.cultures.push(culture)
  return id
}
function convert(source: Record<number, number>, from: number, to: number, n: number) {
  const count = Math.min(source[from] || 0, n)
  if (from === to || count <= 0) return
  source[from]! -= count
  source[to] = (source[to] || 0) + count
  if (!source[from]) delete source[from]
}
export function cultures(w: World, p: Polity, cities: Settlement[], contacts: Row[]) {
  const tolerant = p.policy.tolerance
  const visitor = contacts
    .filter((r) => r.contact > 0)
    .sort((a, b) => b.contact - a.contact || a.a - b.a || a.b - b.b)[0]
  const neighbor = visitor ? w.polities[(visitor.a === p.id ? visitor.b : visitor.a) - 1] : undefined
  for (const c of cities) {
    const shares: Record<number, number> = c.cultures,
      faiths: Record<number, number> = c.faiths
    const local = major(shares)
    const minority = Object.keys(shares)
      .map(Number)
      .filter((id) => id !== local)
      .sort((a, b) => shares[b]! - shares[a]! || a - b)[0]
    const contact = clip((visitor?.contact || 0) / 2)
    c.isolation = contact < 0.1 && Math.abs(c.migration || 0) < c.n * 0.005 ? (c.isolation || 0) + 1 : 0
    c.bilingual =
      minority && shares[minority]! >= 0.1 * c.n && c.second === minority ? (c.bilingual || 0) + 1 : 0
    c.second = minority || 0
    if (c.n >= 500 && (c.isolation >= 100 || c.bilingual >= 50)) {
      const mixed = c.bilingual >= 50 && minority
      const parents = mixed ? [local, minority] : [local]
      const id = newCulture(w, c, parents)
      convert(shares, local, id, shares[local]!)
      if (mixed) convert(shares, minority, id, shares[minority]!)
      socialEvent(w, p, 'culture', mixed ? '两支语言长期并用，逐渐融合' : '连续百年孤立，出现新的方言群体', {
        settlement: c.id,
        before: parents.map((id) => w.cultures[id - 1]?.name || '地方文化').join('、'),
        after: w.cultures[id - 1]!.name,
        culture: id,
      })
      c.isolation = c.bilingual = 0
    } else if (minority) {
      const exact =
        shares[minority]! * 0.02 * (0.25 + 0.25 * c.literacy + 0.25 * contact + 0.25 * tolerant) +
        (c.adoptCarry || 0)
      const converted = Math.min(Math.floor(exact), Math.floor(c.n * 0.02))
      c.adoptCarry = fixed(exact - Math.floor(exact))
      convert(shares, minority, local, converted)
    }
    c.ritualYears =
      p.tech.includes('hearth') || p.system === 'temple' || c.damage > 0 ? (c.ritualYears || 0) + 1 : 0
    if (c.n >= 500 && c.ritualYears >= 3 && !c.localFaith) {
      const id = nextId(w, 'faith')
      c.localFaith = id
      w.faiths.push({ id, name: placeBase(c.name) + '祭仪', birth: w.day, settlement: c.id, n: 0 })
      socialEvent(w, p, 'faith', '连续三年公共仪式形成地方信仰', {
        settlement: c.id,
        before: '无组织',
        after: w.faiths[id - 1]!.name,
        faith: id,
      })
    }
    const preached = neighbor?.faith && tolerant * contact > 0.4 ? neighbor.faith : c.localFaith || 0
    const incumbent = major(faiths)
    const to = tolerant < 0.15 && p.system !== 'temple' ? 0 : preached
    const from =
      incumbent === to
        ? Object.keys(faiths)
            .map(Number)
            .find((id) => id !== to)
        : incumbent
    if (from != null && (to || tolerant < 0.15)) {
      const interest = to ? 0.28 + 0.37 * contact + 0.35 * tolerant : 0.5
      const exact = faiths[from]! * 0.01 * interest + (c.faithCarry || 0)
      c.faithCarry = fixed(exact - Math.floor(exact))
      convert(faiths, from, to, Math.min(Math.floor(c.n * 0.01), Math.floor(exact)))
    }
    c.culture = major(shares)
    c.faith = major(faiths)
    for (const g of c.groups) {
      g.culture = c.culture
      g.faith = c.faith
    }
    if (tolerant < 0.4)
      c.unrest = fixed(clip(c.unrest + (0.4 - tolerant) * 0.05 * (1 - (faiths[c.faith] || 0) / c.n)))
  }
  p.culture = major(countShares(cities, 'cultures'))
  p.faith = major(countShares(cities, 'faiths'))
}
export function census(w: World) {
  for (const c of w.cultures) c.n = 0
  for (const f of w.faiths) f.n = 0
  for (const c of w.cities)
    if (c.n > 0) {
      for (const id in c.cultures) if (w.cultures[+id - 1]) w.cultures[+id - 1]!.n += c.cultures[id]
      for (const id in c.faiths) if (w.faiths[+id - 1]) w.faiths[+id - 1]!.n += c.faiths[id]
    }
}
