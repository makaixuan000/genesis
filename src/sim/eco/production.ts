import spec from '../../../spec/economy.json'
import { clip, fixed, type Settlement, type Polity, type Row, type World } from '../state'
import { collect, consumption, factors, getAccount, known, names, needs, owner, stoneDistance } from './base'
import { money, mul, times } from './math'

type Recipe = {
  id: string
  tech: string | null
  site: string | null
  ins: [string, number][]
  outs: [string, number][]
  main: string
  yield: number
  resource: string
  sector: number
}
const byProduct: Record<string, Recipe[]> = {}
const industrial = new Set('grain flour food fruit fish herbs livestock meat salt'.split(' '))
for (const row of spec.recipes) {
  const outs = Object.entries(row.outputs),
    main = outs[0]![0]
  const item: Recipe = {
    id: row.id,
    tech: row.tech,
    site: row.site,
    ins: Object.entries(row.inputs),
    outs,
    main,
    yield: outs[0]![1],
    resource: row.id === 'woodcut' ? 'wood' : ['ironOre', 'copper', 'oil', 'coal'].includes(main) ? main : '',
    sector: industrial.has(main)
      ? 0
      : ['education', 'finance', 'care', 'software', 'books'].includes(main)
        ? 3
        : main === 'transport'
          ? 2
          : 1,
  }
  for (const [k] of item.outs) (byProduct[k] ??= []).push(item)
}
const bypass = new Set(['powerStation', 'renewables'])
const quotes = (p: Polity, r: Recipe) => !r.tech || p.tech.includes(r.tech)
export class Production {
  world: World
  s: Settlement
  p: Polity
  mod: Row
  raw: Row
  cap: Row
  places: Row
  labor: number
  total: number
  efficiency: number
  wild: number
  automation: number
  attempted = new Set<string>()
  stack = new Set<string>()
  previous: Row
  flexibility: number
  obligations: number
  committed: number[] = [0, 0, 0, 0]
  constructor(w: World, s: Settlement) {
    this.world = w
    this.s = s
    this.p = owner(w, s)
    this.mod = this.p.mod
    const { l, cap, hours, family } = factors(w, s, this.p, true)
    this.raw = l.raw
    this.cap = cap
    s.quarryHops = l.hills ? 0 : stoneDistance(w, s)
    this.places = {
      wild: l.area > s.farm,
      forest: l.forest,
      hills: l.hills || s.quarryHops,
      waters: l.waters,
      cropland: s.farm,
      pasture: cap.pasture,
      coast: s.port,
      copper: l.raw.copper,
      ironOre: l.raw.ironOre,
      oil: l.raw.oil,
      coal: l.raw.coal,
    }
    this.total = this.labor = hours * 1000
    this.efficiency = Math.round(this.mod.laborEfficiency * 1e6)
    this.wild = Math.floor(family)
    this.automation = Math.min(0.99, this.mod.automation || 0, this.p.policy.automationCap ?? 0.99)
    this.previous = s.sectors || []
    this.flexibility = this.previous.length && s.coverage >= 0.97 ? Math.floor(this.total * 0.2) : this.total
    this.obligations = 0
    s.robotCapacity = Math.min(s.installedRobots * 8, Math.floor(this.total * this.automation))
    s.humanWork = 0
    s.robotWork = 0
    s.powerOutput = 0
    s.robotPower = 0
    s.work = {}
    s.bottleneck = ''
    s.shortfalls = {}
    s.ledger = {}
    if (w.day % 360 === 30) {
      s.fuelUsed = 0
      s.nominalYearGdp = 0
      s.yearGdp = 0
    }
    for (const g of s.groups)
      Object.assign(g, {
        income: 0,
        wages: 0,
        labor: 0,
        tax: 0,
        dividend: 0,
        freight: 0,
        subsidy: 0,
        food: 0,
        interest: 0,
      })
    if (s.militaryUse) {
      for (const k of ['food', 'tools', 'arms']) {
        const q = s.militaryUse[k] || 0
        if (q) {
          const a = getAccount(s, k)
          a.military = q
          a.opening += q
        }
      }
    }
  }
  cost(r: Recipe, urgent: boolean) {
    let value = this.s.wageRate || 2000
    for (const [k, q] of r.ins) {
      value += (q * this.s.price[k]!) / 1000
      if (!this.s.stock[k] && this.stack.has(k)) return Infinity
    }
    if (urgent) {
      if (r.id === 'forage') return 1000 / this.wild
      if (r.id === 'porridge') return 0.245
      if (r.id === 'steamMill') return this.s.tractor ? 0.065 : 0.27
      if (r.id === 'bakery') return 0.285
      if (r.id === 'fishCook') return 0.48
    }
    return value / (r.id === 'forage' ? this.wild : r.yield)
  }
  viable(r: Recipe) {
    return (!r.site || this.places[r.site]) && quotes(this.p, r)
  }
  bound(r: Recipe) {
    if (r.resource) return this.raw[r.resource]
    switch (r.id) {
      case 'forage':
        return this.cap.wild
      case 'farm':
        return Math.floor((this.cap.cropland * 16) / 15)
      case 'tractorFarm':
        return Math.floor((this.cap.cropland * 16) / 5)
      case 'orchard':
        return this.cap.cropland
      case 'angling':
        return this.cap.waters
      case 'herd':
        return this.cap.pasture
      default:
        return Number.MAX_SAFE_INTEGER
    }
  }
  use(r: Recipe, n: number) {
    if (r.resource) {
      collect(this.world, this.s, r.resource, n)
      this.raw[r.resource] -= n
    }
    switch (r.id) {
      case 'forage':
        this.cap.wild -= n
        break
      case 'farm':
        this.cap.cropland -= Math.ceil((n * 15) / 16)
        break
      case 'tractorFarm':
        this.cap.cropland -= Math.ceil((n * 5) / 16)
        this.s.tractor = true
        break
      case 'orchard':
        this.cap.cropland -= n
        break
      case 'angling':
        this.cap.waters -= n
        break
      case 'herd':
        this.cap.pasture -= n
        break
    }
  }
  take(k: string, n: number) {
    const s = this.s
    getAccount(s, k).input += n
    s.stock[k]! -= n
    if (k === 'fuel' || k === 'coal') s.fuelUsed += n
  }
  produce(r: Recipe, target: number, key: string, urgent: boolean) {
    const s = this.s,
      rate =
        r.id === 'forage'
          ? this.wild
          : r.id === 'quarry'
            ? Math.floor(r.yield / (1 + s.quarryHops * 0.5))
            : r.yield
    const pay = key === r.main ? rate : r.outs.find((x) => x[0] === key)![1]
    const requested = mul(target, 1000, pay, true)
    const workLimit = mul(this.labor + s.robotCapacity - s.robotWork, this.efficiency, 1e6)
    let work = Math.min(requested, workLimit)
    const available = this.bound(r)
    if (available !== Number.MAX_SAFE_INTEGER) work = Math.min(work, mul(available, 1000, rate))
    if (work <= 0) return
    for (const [k, q] of r.ins) {
      const ask = mul(q, work, 1000, true)
      if (s.stock[k]! < ask) {
        this.make(k, ask, urgent)
        work = Math.min(work, mul(s.stock[k]!, 1000, q))
      }
      if (!work) return
    }
    // Upstream work can consume both time and common inputs. Recheck once, immediately before posting.
    let bots = 0
    if (this.automation && !bypass.has(r.id) && !this.stack.has('power')) {
      bots = Math.min(
        s.robotCapacity - s.robotWork,
        Math.floor(mul(work, 1e6, this.efficiency, true) * this.automation),
      )
      const need = Math.ceil(bots / 10)
      if (need > s.stock.power!) this.make('power', need, false)
      bots = Math.min(bots, s.stock.power! * 10, s.robotCapacity - s.robotWork)
    }
    for (const [k, q] of r.ins) work = Math.min(work, mul(s.stock[k]!, 1000, q))
    if (!urgent && this.previous.length) {
      const room = this.flexibility + Math.max(0, (this.previous[r.sector] || 0) - this.committed[r.sector]!)
      work = Math.min(work, mul(room + bots, this.efficiency, 1000000))
    }
    work = Math.min(work, mul(this.labor + bots, this.efficiency, 1000000))
    let time = mul(work, 1000000, this.efficiency, true)
    bots = Math.min(bots, time)
    const power = r.ins.find((x) => x[0] === 'power')
    if (power) {
      bots = Math.min(bots, (s.stock.power! - mul(work, power[1], 1000, true)) * 10)
      work = Math.min(work, mul(this.labor + bots, this.efficiency, 1000000))
      time = mul(work, 1000000, this.efficiency, true)
      bots = Math.min(bots, time)
    }
    const amount = mul(work, rate, 1000)
    if (!amount || !mul(work, pay, 1000)) return
    const people = time - bots
    this.labor -= people
    this.flexibility = Math.max(
      0,
      this.flexibility -
        Math.max(0, people - Math.max(0, (this.previous[r.sector] || 0) - this.committed[r.sector]!)),
    )
    this.committed[r.sector]! += people
    s.humanWork += people
    s.work[r.id] = (s.work[r.id] || 0) + time
    if (bots > 0) {
      s.robotWork += bots
      const extra = Math.ceil(bots / 10)
      this.take('power', extra)
      s.robotPower += extra
    }
    for (const [k, q] of r.ins) this.take(k, mul(q, work, 1000, true))
    this.use(r, amount)
    for (const [k, q] of r.outs) {
      const n = k === r.main ? amount : mul(q, work, 1000)
      getAccount(s, k).produced += n
      s.stock[k] = money(s.stock[k]! + n, k)
      if (k === 'power') s.powerOutput += n
    }
  }
  make(key: string, target: number, urgent = false) {
    const s = this.s
    if (target <= s.stock[key]! || this.stack.size >= 12) return
    const routes = byProduct[key]!
    const cyclic = this.stack.has(key)
    if (cyclic && key !== 'tools') return
    if (!cyclic) this.stack.add(key)
    if (routes.length === 1) {
      if (this.viable(routes[0]!)) this.produce(routes[0]!, target - s.stock[key]!, key, urgent)
    } else {
      const candidates = routes.filter((r) => this.viable(r) && (!cyclic || r.id === 'handTools'))
      candidates.sort((a, b) => this.cost(a, urgent) - this.cost(b, urgent) || (a.id < b.id ? -1 : 1))
      for (const r of candidates) {
        if (s.stock[key]! >= target) break
        this.produce(r, target - s.stock[key]!, key, urgent)
      }
    }
    if (!cyclic) this.stack.delete(key)
    if (target > s.stock[key]!) {
      const missing = target - s.stock[key]!
      s.shortfalls[key] = Math.max(missing, s.shortfalls[key] || 0)
      if (!s.bottleneck)
        s.bottleneck =
          names[key] + '缺口 ' + missing / 1000 + ' · ' + (this.labor ? '场地或原料受限' : '劳力不足')
    }
  }
  order(key: string, qty: number, reserve: number = 0) {
    const s = this.s
    const a = getAccount(s, key)
    a.needed = qty
    a.target = reserve
    this.make(key, qty + reserve)
  }
  run() {
    const s = this.s,
      p = this.p,
      n = s.n
    s.pressure = n >= 550 && (n >= s.capacity * 0.85 || !!s.mineralShortage)
    const reserve = s.pressure || s.foodContract ? 5 : 2
    s.preferredReserve = reserve
    const meals = n * 1000
    const food = getAccount(s, 'food')
    food.needed = meals
    food.target = meals * reserve
    if (s.trial && known(p, 'agriculture')) {
      this.make(
        'grain',
        s.stock.grain! + Math.max(1, Math.floor(Math.min(n * 100, this.cap.cropland * 0.7))),
        true,
      )
      s.trial--
    }
    if (this.automation > 0) this.make('power', Math.ceil(s.robotCapacity / 10), true)
    if (known(p, 'spaceflight') && p.capital === s.id) {
      this.make('orbital', known(p, 'deepSpace') ? 5000 : 1000)
      if (known(p, 'deepSpace')) this.make('power', 5000 + Math.ceil(s.robotCapacity / 10))
    }
    const saving = reserve === 5 ? 0.35 : 0.1
    const extra = Math.max(0, Math.min(food.target - s.stock.food!, Math.floor(meals * saving)))
    const rush = s.stock.food! < meals || s.coverage < 0.98
    const target = Math.min(
      meals * (1 + reserve),
      Math.max(meals + food.target - meals * reserve, s.stock.food! + meals + extra),
    )
    this.make('food', target, rush)
    if (s.stock.food! < meals) this.make('food', meals, true)
    s.foodPlan = Math.max(0, 3 * meals - s.stock.food!)
    s.foodArrived = 0
    for (const key of consumption.slice(1)) {
      if (!s.stock[key] && !byProduct[key]!.some((r) => this.viable(r))) continue
      const wish = needs[key] * n
      const investment = key === 'housing' && s.housing < n * 1.25 ? n * 4 : 0
      const basic = key === 'salt' || key === 'cloth' || key === 'housing'
      const service = key === 'finance' || key === 'education' || key === 'care'
      const buffer = service ? 0 : Math.floor(wish * 0.5)
      this.order(key, wish + investment, buffer)
      if (basic) continue
    }
    const tools = n * (s.reserveTools || 35)
    if (
      s.reserveTools > 35 &&
      s.open &&
      s.port &&
      this.world.routes.some((r) => r.sea && !r.blocked && r.treaty && (r.a === s.id || r.b === s.id))
    ) {
      // A committed import order is tried before devoting scarce domestic metal to toolmaking.
      const a = getAccount(s, 'tools')
      a.target = tools
      if (tools > s.stock.tools!) s.shortfalls.tools = tools - s.stock.tools!
    } else this.order('tools', 0, tools + (s.toolContract ? Math.ceil(n * 85) : 0))
    if (s.toolContract) this.order('timber', 0, n * 175)
    if (known(p, 'metallurgy') && p.policy.militaryShare > 0 && s.arsenal < 25 * n)
      this.order('arms', Math.min(n * 5, n * 25 - s.arsenal))
    if (s.port && known(p, 'sailing')) this.order('transport', Math.ceil(n * 0.8), Math.ceil(n * 15))
    if (s.port && known(p, 'sailing') && s.stock.ships! < n * 10) this.order('ships', 0, n * 10)
    if (this.automation > 0) {
      const required = Math.ceil((this.automation * this.total) / 8)
      if (required > s.installedRobots) this.order('robots', required - s.installedRobots)
    }
    if (known(p, 'electricity')) this.make('power', Math.ceil(n * 0.5))
    if (s.exportsRequested) {
      const keys = Object.keys(s.exportsRequested).sort()
      for (const k of keys) {
        const a = getAccount(s, k)
        const leftover = Math.min(n * 250, s.exportsRequested[k])
        if (k !== 'food' && leftover > 0) this.make(k, a.needed + a.target + leftover)
      }
    }
    s.exportsRequested = {}
    s.sectors = this.committed
    s.workSupply = this.total
    s.unemployment = this.total ? fixed(clip(this.labor / this.total)) : 0
    s.nonfood = s.humanWork ? fixed(1 - this.committed[0]! / s.humanWork) : 0
    const scarce = ['coal', 'copper', 'ironOre', 'oil'].find((k) => s.shortfalls[k] >= s.n && !this.raw[k])
    s.scarceMonths = scarce ? (s.missingOre === scarce ? s.scarceMonths + 1 : 1) : 0
    s.missingOre = scarce || ''
    s.mineralShortage = s.scarceMonths >= 6
    for (const k of Object.keys(s.shortfalls)) {
      const a = getAccount(s, k)
      if (k !== 'food') a.ordered = Math.max(0, s.shortfalls[k])
    }
    food.ordered = s.foodPlan
  }
}
