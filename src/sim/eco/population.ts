import {
  clip,
  emit,
  fixed,
  nextId,
  type World,
  type Group,
  type Settlement,
  type Row,
  type Region,
} from '../state'
import { goods, foraging, foodMonths, fromCulture, initCity, known, owner, factors, roles } from './base'
import { divide, mean, money, mul, times, vitalRates } from './math'
import { isCoast, pathfind } from '../geo'
import { refreshRoutes } from './market'

const ids = (a: Row) =>
  Object.keys(a)
    .map(Number)
    .sort((a, b) => a - b)
function splitCounts(values: Row, n: number) {
  const keys = ids(values)
  const counts = divide(
    n,
    keys.map((id) => values[id]),
    keys,
  )
  const out: Row = {}
  for (let i = 0; i < keys.length; i++) if (counts[i]) out[keys[i]!] = counts[i]
  return out
}
function applyCounts(values: Row, delta: Row, sign: number) {
  for (const k in delta) {
    values[k] = (values[k] || 0) + delta[k] * sign
    if (!values[k]) delete values[k]
  }
}
export function people(w: World, s: Settlement, delta: number, options: Row = {}) {
  if (!Number.isSafeInteger(delta) || s.n + delta < 0) throw Error('人口数量越界')
  if (!s.groups.length) s.groups.push(fromCulture(w, s, 0, 0, roles[0]!))
  const next = money(s.n + delta)
  const byGroup = s.n
    ? divide(
        next,
        s.groups.map((g) => g.n),
        s.groups.map((g) => g.id),
      )
    : [next]
  for (let i = 0; i < s.groups.length; i++) s.groups[i]!.n = byGroup[i] || 0
  if (delta > 0) {
    applyCounts(s.cultures, { [options.culture ?? s.culture]: delta }, 1)
    applyCounts(s.faiths, { [options.faith ?? s.faith]: delta }, 1)
    w.highWater += delta
  } else {
    s.cultures = splitCounts(s.cultures, next)
    s.faiths = splitCounts(s.faiths, next)
    s.army = Math.min(s.army, Math.floor(next * 0.08))
  }
  s.n = next
  s.externalPeople = (s.externalPeople || 0) + delta
  if (options.cargo != null) {
    if (typeof options.cargo !== 'object' || Array.isArray(options.cargo) || delta <= 0)
      throw Error('随行物资格式错误')
    for (const [key, val] of Object.entries(options.cargo as Record<string, number>)) {
      money(val, '随行物资')
      if (key === 'cash' || key === 'mills' || key === 'cashMills')
        s.groups[0]!.cash = money(s.groups[0]!.cash + val)
      else if (goods.includes(key)) s.stock[key] = money(s.stock[key]! + val)
      else throw Error('未知随行物资')
    }
  }
}
type Parcel = {
  source: Settlement
  dest: Settlement
  n: number
  culture: Row
  faith: Row
  groups: Group[]
  food: number
  tools: number
  loans: Row[]
}
function withdraw(w: World, source: Settlement, dest: Settlement, n: number, found: boolean): Parcel {
  const stock = source.stock
  if (!Number.isSafeInteger(n) || n <= 0 || n > source.n - source.army) throw Error('可迁人口不足')
  const food = found ? n * 2000 : 0,
    tools = found ? Math.max(1, mul(stock.tools!, n, source.n)) : 0
  if (stock.food! < food || stock.tools! < tools) throw Error('需携带两个月口粮和分摊工具')
  const culture = splitCounts(source.cultures, n),
    faith = splitCounts(source.faiths, n)
  applyCounts(source.cultures, culture, -1)
  applyCounts(source.faiths, faith, -1)
  const part = divide(
    n,
    source.groups.map((g) => g.n),
    source.groups.map((g) => g.id),
  )
  const groups: Group[] = [],
    loans: Row[] = []
  for (let i = 0; i < source.groups.length; i++) {
    const g = source.groups[i]!,
      count = part[i]!
    if (!count) continue
    const cash = mul(g.cash, count, g.n)
    groups.push({ ...g, n: count, cash })
    for (const p of w.polities)
      if (p.bonds?.length) {
        for (const bond of p.bonds)
          if (bond.city === source.id && bond.group === g.id) {
            const amount = mul(bond.amount, count, g.n)
            if (amount) {
              loans.push({ ...bond, city: dest.id, amount, owner: p.id })
              bond.amount -= amount
            }
          }
        p.bonds = p.bonds.filter((b: Row) => b.amount)
      }
    g.n -= count
    g.cash -= cash
  }
  stock.food! -= food
  stock.tools! -= tools
  source.n -= n
  source.migration -= n
  source.yearOut += n
  return { source, dest, n, culture, faith, groups, food, tools, loans }
}
function deposit(w: World, parcel: Parcel) {
  const { dest, source, n, culture, faith, groups, food, tools, loans } = parcel
  dest.n += n
  dest.migration += n
  dest.yearIn += n
  dest.stock.food! += food
  dest.stock.tools! += tools
  applyCounts(dest.cultures, culture, 1)
  applyCounts(dest.faiths, faith, 1)
  for (const g of groups) {
    let fresh = dest.groups.find((u) => u.role === g.role)
    if (!fresh) {
      fresh = fromCulture(w, dest, 0, 0, g.role)
      dest.groups.push(fresh)
    }
    for (const k of ['months', 'exposure', 'care'])
      fresh[k] = fixed(((fresh[k] || 0) * fresh.n + (g[k] || 0) * g.n) / (fresh.n + g.n))
    fresh.n += g.n
    fresh.cash += g.cash
    for (const claim of loans)
      if (claim.group === g.id) {
        const p = w.polities[claim.owner - 1]!
        p.bonds.push({
          group: fresh.id,
          city: dest.id,
          amount: claim.amount,
          due: claim.due,
          late: claim.late,
        })
      }
  }
  if (source.polity !== dest.polity) {
    const rel = w.relations.find(
      (r) => r.a === Math.min(source.polity, dest.polity) && r.b === Math.max(source.polity, dest.polity),
    )
    if (rel) rel.migrants = (rel.migrants || 0) + n
  }
  emit(w, 'migration', {
    settlement: dest.id,
    region: dest.region,
    polity: dest.polity,
    from: source.id,
    to: dest.id,
    nameAtTime: dest.name,
    before: dest.n - n,
    after: dest.n,
    count: n,
    reason: source.name + ' 迁入 ' + dest.name,
    severity: n >= 100 ? 2 : 1,
  })
}
export function transferPeople(w: World, source: Settlement, dest: Settlement, n: number, found = true) {
  if (source.id === dest.id) throw Error('迁出与迁入地相同')
  deposit(w, withdraw(w, source, dest, n, found))
  if (found) {
    dest.housing = Math.max(dest.housing, dest.n * 1.5)
    dest.yearStart = 0
    factors(w, dest, owner(w, dest))
  }
}
export function migrate(w: World) {
  type Request = { src: Settlement; dst: Settlement; score: number; qty: number }
  const best = new Map<number, Request>()
  const entries = new Map<number, Request[]>()
  for (const s of w.cities) {
    s.migration = 0
    s.migrationReason = ''
    s.q = mean(s.qValues)
  }
  function proposal(src: Settlement, dst: Settlement, cost: number) {
    if (!src.n || !dst.n || dst.capacity <= dst.n) return
    const score = fixed(dst.q - src.q - cost / 1800 - (src.culture === dst.culture ? 0 : 0.1))
    const current = best.get(src.id)
    if (
      score < 0.1 ||
      (current && (current.score > score || (current.score === score && current.dst.id < dst.id)))
    )
      return
    best.set(src.id, { src, dst, score, qty: 0 })
  }
  for (const r of w.routes)
    if (!r.blocked) {
      const a = w.cities[r.a - 1]!,
        b = w.cities[r.b - 1]!
      proposal(a, b, r.cost)
      proposal(b, a, r.cost)
    }
  for (const s of w.cities)
    if (s.n) {
      const v = best.get(s.id)
      if (!v) {
        if (s.famine || s.war || s.capacity < s.n) s.migrationReason = '无可达且有余量的更好去处'
        continue
      }
      const desired =
        Math.round(Math.min(s.famine || s.war ? 0.2 : 0.08, 0.12 * v.score) * 1e6) * s.n + s.migrationCarry
      s.migrationCarry = desired % 1000000
      v.qty = Math.min(s.n - s.army, Math.floor(desired / 1e6))
      if (!v.qty) continue
      if (!entries.has(v.dst.id)) entries.set(v.dst.id, [])
      entries.get(v.dst.id)!.push(v)
    }
  const parcels: Parcel[] = []
  for (const [id, list] of entries) {
    const dest = w.cities[id - 1]!
    const accepted = Math.min(
      dest.capacity - dest.n,
      list.reduce((a, b) => a + b.qty, 0),
    )
    const shares = divide(
      accepted,
      list.map((r) => r.qty),
      list.map((r) => r.src.id),
    )
    list.forEach((r, i) => {
      if (shares[i]) parcels.push(withdraw(w, r.src, dest, shares[i]!, false))
      else r.src.migrationReason = '目的地余量不足'
    })
  }
  for (const parcel of parcels) deposit(w, parcel)
}
function rateRoll(n: number, rate: number, carry: number) {
  const factor = Math.round(rate * 1000000)
  if (Number.isSafeInteger(n * factor + carry))
    return [Math.floor((n * factor + carry) / 1000000), (n * factor + carry) % 1000000] as const
  const amount = BigInt(n) * BigInt(factor) + BigInt(carry)
  return [Number(amount / 1000000n), Number(amount % 1000000n)] as const
}
export function births(w: World) {
  let total = 0
  const growth: number[] = []
  for (const s of w.cities) {
    s.highWaterCash = 0
    if (!s.n) {
      growth.push(0)
      continue
    }
    const p = owner(w, s)
    const d = known(p, 'electricity') ? 1 : known(p, 'steam') ? 0.5 : 0
    let coverage = 0,
      health = 0
    for (const g of s.groups) {
      coverage += g.n * (g.months ? g.exposure / g.months : s.coverage)
      health += g.n * (g.months ? g.care / g.months : s.health)
      g.exposure = 0
      g.months = 0
      g.care = 0
    }
    const { b, m } = vitalRates(
      clip(1 - coverage / s.n),
      clip((s.n - s.capacity) / s.n),
      s.pollution,
      clip(health / s.n),
      d,
      s.literacy,
      w.rules.fertilityScale,
      w.rules.lifespan,
    )
    s.birthRate = b
    s.deathRate = m
    const [born, bc] = rateRoll(s.n, b, s.birthCarry),
      [dead, dc] = rateRoll(s.n, m, s.deathCarry)
    s.births = born
    s.birthCarry = bc
    s.deaths = Math.min(dead, s.n)
    s.deathCarry = dc
    const next = s.n + born - s.deaths
    const counts = divide(
      next,
      s.groups.map((g) => g.n),
      s.groups.map((g) => g.id),
    )
    for (let i = 0; i < counts.length; i++) s.groups[i]!.n = counts[i]!
    s.cultures = splitCounts(s.cultures, next)
    s.faiths = splitCounts(s.faiths, next)
    s.army = Math.min(s.army, Math.floor(0.08 * next))
    s.yearBalance = {
      start: s.yearStart,
      born,
      dead: s.deaths,
      in: s.yearIn,
      out: s.yearOut,
      external: s.externalPeople || 0,
      losses: s.yearStart + born - s.deaths + s.yearIn - s.yearOut + (s.externalPeople || 0) - next,
      end: next,
    }
    if (!next)
      emit(w, 'ruins', {
        settlement: s.id,
        polity: s.polity,
        region: s.region,
        nameAtTime: s.name,
        before: s.n,
        after: 0,
        reason: '最后居民离世',
        severity: 2,
      })
    s.n = next
    s.yearStart = next
    s.yearIn = 0
    s.yearOut = 0
    s.externalPeople = 0
    growth.push(Math.max(0, born - s.deaths))
    total += next
  }
  if (total > w.highWater && growth.some(Boolean)) {
    const added = total - w.highWater
    const units = divide(
      added,
      growth,
      w.cities.map((s) => s.id),
    )
    for (let i = 0; i < units.length; i++)
      if (units[i]) {
        const s = w.cities[i]!,
          n = units[i]!
        s.cash += n * 500
        const household = divide(
          n * 2000,
          s.groups.map((g) => g.n),
          s.groups.map((g) => g.id),
        )
        s.groups.forEach((g, j) => (g.cash += household[j]!))
        s.highWaterCash = n * 2500
      }
    emit(w, 'currency', {
      before: w.highWater,
      after: total,
      amount: added * 2500,
      reason: '人口超过历年最高值，按净新增人口配发',
      severity: 1,
    })
    w.highWater = total
    w.issued += added * 2500
  }
}
function rateSettlement(w: World, s: Settlement) {
  const p = owner(w, s),
    ranks = ['camp', 'village', 'city', 'metro']
  const level = Math.max(0, ranks.indexOf(s.kind))
  const limit = [0, 400, 2500, 50000][level]!
  s.degraded = s.n < limit * 0.7 ? s.degraded + 1 : 0
  let rank = level
  if (s.degraded >= 2) rank = Math.max(0, level - 1)
  else if (level === 0 && s.n >= 400 && s.settled >= 12 && known(p, 'agriculture') && s.farm) rank++
  else if (level === 1 && s.n >= 2500 && s.industrial >= 12 && (s.infra >= 0.15 || s.port)) rank++
  else if (level === 2 && s.n >= 50000 && (s.schooling || s.health) && s.importTotal > 0) rank++
  if (level !== rank) {
    emit(w, rank > level ? 'upgrade' : 'downgrade', {
      settlement: s.id,
      polity: p.id,
      region: s.region,
      nameAtTime: s.name,
      before: s.kind,
      after: ranks[rank],
      reason: rank > level ? '人口、生产与设施达到升格条件' : '人口连续两年未达到维持门槛',
      severity: 2,
    })
    s.kind = ranks[rank]!
    s.degraded = 0
  }
  s.housing = fixed(
    Math.max(s.housing * (0.98 - 0.03 * clip(s.damage / 12)), p.kind === 'band' ? 200 * s.area : 0),
  )
  s.damage = 0
  s.installedRobots = times(s.installedRobots, 0.95)
}
type SettlementPlan = { parent: Settlement; region: Region; score: number; dist: number; size: number }
function choose(w: World, s: Settlement) {
  const p = owner(w, s)
  const size = Math.min(s.n - s.army, 500, Math.max(100, Math.floor(0.1 * s.n)))
  if (size < 100 || s.stock.tools! < 1) return
  const reach = s.port && s.open && known(p, 'ocean') && s.stock.ships! >= size * 10
  const check = new Set<number>()
  for (const id of w.regions[s.region - 1]!.neighbors) {
    check.add(id)
    for (const next of w.regions[id - 1]!.neighbors) check.add(next)
  }
  if (reach) for (const r of w.regions) if (r.coast && !r.polity && isCoast(w, r.tile)) check.add(r.id)
  let best: SettlementPlan | undefined
  for (const id of check) {
    const r = w.regions[id - 1]
    if (!r || r.polity || !r.area || r.area * foraging(r.T, r.F, r.W) < size * 1.1 || r.T < 0.7) continue
    if (s.n < s.capacity * 0.85 && s.missingOre && !(r.resources[s.missingOre]! > 0)) continue
    const score = fixed(
      0.35 * r.F + 0.25 * r.W + 0.2 * r.T + 0.1 * Number(!!r.resources.wood) + 0.1 * Number(!!r.river),
    )
    if (best && best.score > score) continue
    const ship = reach && r.coast && isCoast(w, r.tile)
    const dest = { tile: r.tile, port: ship, infra: 0 } as Settlement
    const route = ship ? pathfind(w, s, dest, true) : pathfind(w, s, dest, false)
    if (!route) continue
    const dist = route.cost
    if (best && best.score === score && (best.dist < dist || (dist === best.dist && best.region.id < r.id)))
      continue
    best = { parent: s, region: r, score, dist, size }
  }
  return best
}
export function expand(w: World) {
  const proposals: SettlementPlan[] = []
  for (const s of w.cities)
    if (s.n) {
      rateSettlement(w, s)
      if (s.n < 600 || foodMonths(s) < 4 || (s.n < s.capacity * 0.85 && !s.mineralShortage)) continue
      const option = choose(w, s)
      if (option) proposals.push(option)
    }
  proposals.sort((a, b) => b.score - a.score || a.dist - b.dist || a.parent.id - b.parent.id)
  const count: Row = {}
  for (const { parent: s, region: r, size } of proposals) {
    if (r.polity || count[s.polity] >= 2) continue
    count[s.polity] = (count[s.polity] || 0) + 1
    const id = nextId(w, 'city')
    const c = {
      id,
      tile: r.tile,
      region: r.id,
      hinterland: [r.id],
      name: s.name.replace(/营地|村庄|城$/, '') + '新聚落' + id,
      polity: s.polity,
      n: 0,
      port: false,
      open: true,
      kind: 'camp',
      culture: s.culture,
      faith: s.faith,
    } as unknown as Settlement
    r.polity = c.polity
    initCity(w, c)
    w.cities.push(c)
    transferPeople(w, s, c, size, true)
    s.pressure = false
    emit(w, 'colony', {
      settlement: c.id,
      region: r.id,
      polity: s.polity,
      nameAtTime: c.name,
      before: 0,
      after: size,
      from: s.id,
      reason: s.name + ' 拨出居民、家财、工具和两月口粮',
      severity: 2,
    })
  }
  if (proposals.length) refreshRoutes(w, true)
}
