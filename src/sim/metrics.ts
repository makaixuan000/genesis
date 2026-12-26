import type { World, Row, Settlement } from './state'
import { alive } from './state'
export const foodMonths = (s: Settlement) => (s.n ? (s.stock.food || 0) / (s.n * 1000) : null)
export const population = (w: World) => w.cities.reduce((n, s) => n + s.n, 0)
export function metrics(w: World, city = 0, polity = 0): Row {
  const a = city ? [w.cities[city - 1]!] : polity ? w.cities.filter((s) => s.polity === polity) : w.cities
  const ps = polity ? w.polities.filter((p) => p.id === polity) : w.polities.filter(alive)
  const sum = (fn: (s: Settlement) => number) => a.reduce((n, s) => n + (fn(s) || 0), 0)
  const pop = sum((s) => s.n),
    stock = sum((s) => s.stock.food || 0) / 1000,
    gdp = sum((s) => s.gdp),
    robots = sum((s) => s.robotWork),
    human = sum((s) => s.humanWork)
  let res: Row = {
    day: w.day,
    pop,
    stock,
    food: pop ? stock / pop : null,
    gdp,
    perCapita: pop ? gdp / pop : null,
    consumption: pop ? sum((s) => s.ledger.food?.consumed) / 1000 / pop : null,
    migration: sum((s) => s.migration),
    imports: sum((s) => s.ledger.food?.imports) / 1000,
    price: a[0]?.price.food ?? null,
    famine: sum((s) => (s.famine ? 1 : 0)),
    automation: robots + human ? robots / (robots + human) : null,
    treasury: ps.reduce((n, p) => n + p.treasury, 0) / 1000,
    debt: ps.reduce((n, p) => n + p.debt, 0) / 1000,
    states: ps.filter((p) => p.kind === 'state').length,
    bands: ps.filter((p) => p.kind === 'band').length,
    tech: ps.reduce((n, p) => n + p.tech.length, 0),
    wars: w.wars.length,
    trade: w.routes.reduce((n, r) => n + (r.used || 0), 0) / 1000,
    warDead: w.warDead || 0,
    military: sum((s) => s.soldierPay) / 1000,
  }
  for (const k of [
    'happiness',
    'unemployment',
    'literacy',
    'inequality',
    'pollution',
    'realIncome',
    'coverage',
  ])
    res[k] = pop ? sum((s) => s.n * s[k]) / pop : null
  return res
}
export function sample(w: World) {
  const m = metrics(w)
  m.cities = w.cities.map((s) => [s.n, foodMonths(s), s.gdp || 0, s.happiness, s.migration || 0, s.polity])
  w.months.push(m)
  if (w.months.length > 120) w.months.shift()
  if (w.day % 360 === 0 && w.day) {
    const year = w.months.slice(-12),
      sum = (k: string) => year.reduce((n, r) => n + (r[k] || 0), 0)
    w.years.push({
      ...m,
      gdp: sum('gdp'),
      trade: sum('trade'),
      perCapita: sum('pop') ? (sum('gdp') * 12) / sum('pop') : null,
      cities: m.cities.map((s: number[], i: number) => [
        s[0],
        s[1],
        year.reduce((n, r) => n + (r.cities[i]?.[2] || 0), 0),
        s[3],
        year.filter((r) => r.day % 90 === 0).reduce((n, r) => n + (r.cities[i]?.[4] || 0), 0),
        s[5],
      ]),
      regimes: w.polities.filter(alive).map((p) => [p.id, p.system, p.tech.length, p.treasury, p.debt]),
    })
  }
}
export function metric(w: World, rule: Row) {
  const id = rule.id ?? rule.scope?.id ?? rule.scope?.settlement ?? rule.scope?.polity
  const s = w.cities[id - 1],
    p = w.polities[id - 1]
  switch (rule.metric) {
    case 'day':
      return w.day
    case 'pop':
      return population(w)
    case 'decline': {
      const old = w.months.at(-13)?.pop
      return old ? 1 - population(w) / old : null
    }
    case 'states':
      return w.polities.filter((p) => alive(p) && p.kind === 'state').length
    case 'food':
      return s ? foodMonths(s) : null
    case 'shortage':
      return s?.monthFood?.slice(-3).filter((x: number) => x < 0.8).length
    case 'blocked':
      return w.routes.find((r) => r.id === id)?.blocked ? 1 : 0
    case 'treasury':
      return p?.treasury
    case 'extinct':
      return p && !alive(p) ? 1 : 0
    case 'unlocked':
      return p?.tech.includes(rule.tech) ? 1 : 0
    case 'democracy':
      return w.polities.some((p) => alive(p) && ['charter', 'parliament', 'republic'].includes(p.system))
        ? 1
        : 0
    default:
      return metrics(w)[rule.metric]
  }
}
export function match(w: World, r: Row, events: Row[], initial = false) {
  if (r.kind === 'event')
    return events.some(
      (e) =>
        e.type === r.type &&
        Object.entries(r.filter || {}).every(([k, v]) => e[k] === v) &&
        (!r.first || e.id === w.first[e.type]?.id),
    )
  if (r.kind === 'every') return w.day > r.anchor && (w.day - r.anchor) % r.days === 0
  const v = metric(w, r),
    met = v != null && (r.direction === 'down' ? v < r.value : v >= r.value),
    hit = met && !r.prev
  r.prev = met
  return !initial && hit
}
