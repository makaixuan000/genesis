import spec from '../../../spec/economy.json'
import {
  clip,
  fixed,
  nextId,
  rand32,
  type Group,
  type World,
  type Settlement,
  type Polity,
  type Row,
  type Region,
} from '../state'
import { divide, money, mul, times } from './math'

export const names: Row = {},
  base: Row = {},
  losses: Row = {}
export const goods = spec.goods.map((g) => g.id)
for (const g of spec.goods) {
  names[g.id] = g.name
  base[g.id] = g.price
  losses[g.id] = g.loss
}
export const consumption = [
  'food',
  'salt',
  'cloth',
  'housing',
  'pottery',
  'medicine',
  'care',
  'education',
  'finance',
  'media',
  'luxury',
]
export const needs: Row = spec.monthlyNeeds
export const resources = ['wood', 'copper', 'ironOre', 'coal', 'oil']
export const known = (p: Polity, id: string) => p.tech.includes(id)
export const district = (w: World, s: Settlement) => w.regions[s.region - 1]!
export const owner = (w: World, s: Settlement) => w.polities[s.polity - 1]!
export const foodMonths = (s: Settlement) => (s.n ? s.stock.food! / (1000 * s.n) : 0)
export const roles = ['农牧', '工匠', '商贸', '学者', '业主']
export const forageRate = (t: number) => fixed(2500 * (0.7 + 0.3 * t))
export const foraging = (t: number, f: number, water: number) =>
  fixed(180 * (0.2 + 0.8 * t) * (0.4 + 0.6 * water) * (0.6 + 0.4 * f))
export const farming = (t: number, f: number, water: number) =>
  fixed(900 * (0.15 + 0.85 * f) * (0.15 + 0.85 * water) * (0.2 + 0.8 * t))
export function fromCulture(w: World, s: Settlement, n: number, cash: number, role: string): Group {
  return {
    id: nextId(w, 'group'),
    n,
    cash,
    role,
    culture: s.culture || s.polity,
    faith: s.faith || 0,
    income: 0,
    wages: 0,
    labor: 0,
    tax: 0,
    dividend: 0,
    freight: 0,
    subsidy: 0,
    food: 0,
    interest: 0,
    exposure: 0,
    months: 0,
    care: 0,
  }
}
export function regionIds(s: Settlement): number[] {
  return s.hinterland?.length ? s.hinterland : [s.region]
}
export function land(w: World, s: Settlement) {
  const list = regionIds(s)
  let area = 0,
    f = 0,
    t = 0,
    water = 0,
    forest = 0,
    waters = 0,
    hills = 0,
    pollution = 0
  const raw: Row = { wood: 0, copper: 0, ironOre: 0, coal: 0, oil: 0 }
  for (const id of list) {
    const r = w.regions[id - 1]
    if (!r || !r.area || (r.polity && r.polity !== s.polity)) continue
    const a = r.area / (r.sharing || 1)
    area += a
    f += a * r.F
    t += a * r.T
    water += a * r.W
    pollution += a * (r.pollution || 0)
    if (r.waters || r.coast) waters += a
    if (r.hills) hills += a
    if (r.resources.wood! > 0) forest += a
    for (const k of resources) raw[k] += r.resources[k] || 0
  }
  const weight = 1 / Math.max(1e-9, area)
  pollution = fixed(clip(pollution * weight))
  const F = fixed(clip(f * weight)),
    W = fixed(clip(water * weight)),
    T = fixed(clip(t * weight))
  return { area, F, W, T, waters, hills, forest, raw, pollution }
}
export function sharing(w: World) {
  const counts = new Map<number, number>()
  for (const s of w.cities)
    if (s.n > 0) {
      for (const id of regionIds(s)) counts.set(id, 1 + (counts.get(id) || 0))
    }
  for (const [id, n] of counts) {
    const r = w.regions[id - 1]
    if (r) r.sharing = n
  }
}
// Stone is a non-depleting site in the rules. A camp can fetch it on foot
// through contiguous unclaimed terrain. This never grants farmland or control.
export function stoneDistance(w: World, s: Settlement) {
  const visited = new Set<number>([s.region])
  let current = [s.region]
  for (let hops = 1; hops <= 3; hops++) {
    const next: number[] = []
    for (const id of current)
      for (const near of w.regions[id - 1]!.neighbors) {
        const r = w.regions[near - 1]!
        if (
          visited.has(near) ||
          (r.polity && r.polity !== s.polity) ||
          (r.fireUntil >= w.day && r.fireUntil > 0)
        )
          continue
        if (r.hills) return hops
        visited.add(near)
        next.push(near)
      }
    current = next
  }
  return 0
}
export function factors(w: World, s: Settlement, p: Polity, prepare = false) {
  const l = land(w, s)
  const mod: Row = p.mod
  const portzone = s.landReserve || 0
  const area = Math.max(0, l.area - portzone)
  const F = l.F,
    W = l.W,
    T = l.T
  const water = clip(W + (1 - W) * (mod.droughtBuffer || 0))
  const wild = foraging(T, F, W),
    crop = farming(T, F, water) * mod.farmYield
  const prev = s.farm
  s.farm = Math.min(area, s.farm)
  if (
    prepare &&
    known(p, 'agriculture') &&
    area > s.farm &&
    crop > wild &&
    (s.stock.tools! > 0 || (l.hills && l.forest))
  ) {
    const expanding = s.pressure || s.coverage < 0.99 || s.farm * crop < s.n * 1.4
    if (!s.farm || expanding) {
      const add = fixed(
        Math.min(area - s.farm, 0.01 * area, Math.max(0.005, (s.n * 0.05) / crop), s.stock.tools! / 25),
      )
      if (add > 0) s.farm = fixed(s.farm + add)
    }
  }
  if (!prev && s.farm > 0) s.trial = 3
  s.pollution = l.pollution
  const free = Math.max(0, area - s.farm)
  const cap = {
    wild: Math.floor(free * wild * 1000),
    cropland: Math.floor(crop * s.farm * 1000),
    waters: Math.floor(Math.min(l.waters, area * 0.04) * 150000),
    pasture: Math.floor(free * 240000 * 0.15),
  }
  const hasGrain =
    known(p, 'agriculture') &&
    (s.stock.tools! > 0 || s.stock.grain! > 0 || s.tractor || (l.hills && l.forest))
  const farmCap = hasGrain ? cap.cropland * (s.tractor ? 3 : 1) : 0
  const hours = Math.max(0, Math.floor(0.5 * s.n) - (s.army || 0) - (s.disabled || 0))
  const labor = hours * mod.laborEfficiency
  const family = forageRate(T) * mod.gatherYield
  const agro = s.tractor && known(p, 'steam') ? 16200 : 4000
  const ag = Math.min(agro * labor, farmCap)
  const natural = Math.min(cap.wild, Math.max(0, labor - ag / agro) * family)
  const extra = Math.min(cap.waters, Math.max(0, labor - ag / agro - natural / family) * 1950)
  const potential = Math.floor((ag + natural + extra) / 1000)
  s.productionPotential = potential
  s.area = l.area
  s.wildCap = cap.wild
  s.farmCap = cap.cropland
  s.netTrade = s.netFood.length
    ? s.netFood.reduce((a: number, b: number) => a + b, 0) / s.netFood.length / 1000
    : 0
  s.capacity = Math.floor(
    Math.max(0, Math.min(Math.max(s.housing, p.kind === 'band' ? 200 * area : 0), potential + s.netTrade)),
  )
  return { l, cap, hours, family }
}

export function initCity(w: World, s: Settlement) {
  const p = owner(w, s),
    n = s.n
  const advanced = w.day === 0 && p.kind === 'state' && (w.preset === 'machine' || w.preset === 'strait')
  const machine = advanced && w.preset === 'machine'
  const west = advanced && w.preset === 'strait' && s.id === 1
  const east = advanced && w.preset === 'strait' && s.id === 7
  const river = w.day === 0 && w.preset === 'river' && s.id === 1
  const single = n < 8 || p.kind === 'band'
  const groupCounts = divide(
    n,
    single ? [100] : machine ? (p.id <= 4 ? [28, 47, 9, 11, 5] : [50, 21, 16, 8, 5]) : [65, 19, 9, 4, 3],
  )
  s.culture = s.culture || p.culture || p.id
  s.faith = s.faith || 0
  s.cultures = { [s.culture]: n }
  s.faiths = { [s.faith]: n }
  s.groups = groupCounts.map((size, i) => fromCulture(w, s, size, size * (advanced ? 5000 : 2000), roles[i]!))
  s.price = { ...base }
  s.stock = Object.fromEntries(goods.map((k) => [k, 0]))
  s.stock.food = n * (river ? 6000 : west ? 2000 : east ? 8000 : advanced ? 4500 : 750)
  s.stock.tools = n * (advanced ? 100 : 35)
  s.cash = n * (advanced ? 4000 : 500)
  s.kind = s.kind || (machine ? 'metropolis' : advanced ? 'city' : 'camp')
  s.open = s.open ?? !!s.port
  Object.assign(s, {
    infra: advanced ? 0.75 : 0,
    army: s.army || 0,
    arsenal: advanced ? 20 * n : 0,
    housing: n * 1.5,
    unrest: 0.15,
    happiness: 0.65,
    health: 0,
    unemployment: 0,
    literacy: machine ? 0.87 : advanced ? 0.34 : 0,
    migration: 0,
    births: 0,
    deaths: 0,
    coverage: 1,
    realIncome: 0,
    inequality: 0,
    educationPaid: 0,
    farm: 0,
    landReserve: 0,
    capacity: 0,
    pollution: 0,
    robotWork: 0,
    robotCapacity: 0,
    humanWork: 0,
    installedRobots: machine ? Math.floor(n * (p.id <= 4 ? 29 : 22)) : 0,
    powerOutput: 0,
    fuelUsed: 0,
    gdp: 0,
    nominalGdp: 0,
    yearGdp: 0,
    shortage: 0,
    famine: false,
    recovery: 0,
    netFood: [],
    soldierPay: 0,
    work: {},
    ledger: {},
    bottleneck: '',
    shortfalls: {},
    exportsRequested: {},
    monthFood: [],
    settled: 0,
    industrial: 0,
    degraded: 0,
    damage: 0,
    housingService: 1,
    qValues: [],
    lossCarry: {},
    importsDue: 0,
    schooling: 0,
    trial: 0,
    pressure: false,
    birthCarry: rand32(w.seed, w.day, 'population', s.id, 'birth') % 1000000,
    deathCarry: rand32(w.seed, w.day, 'population', s.id, 'death') % 1000000,
    migrationCarry: 0,
    yearStart: n,
    yearIn: 0,
    yearOut: 0,
    highWaterCash: 0,
    foodPlan: 0,
    foodArrived: 0,
    realGdp: 0,
    migrationReason: '',
    yearDeaths: 0,
    yearBirths: 0,
    meals: [],
    starvationMonths: 0,
    priceIndex: 1,
    basket: 1088,
    preferredReserve: 2,
  })
  if (advanced) {
    const l = land(w, s)
    const units = farming(l.T, l.F, clip(l.W + (1 - l.W) * (p.mod.droughtBuffer || 0))) * p.mod.farmYield!
    s.farm = fixed(
      Math.min(l.area * 0.96, (n * (west ? 0.65 : east ? 1.8 : machine ? 0.76 : 1.25)) / Math.max(1, units)),
    )
    if (east || west) s.landReserve = fixed(Math.max(0, l.area - s.farm))
    s.tractor = machine
    const startup: Row = {
      timber: 140,
      stone: 70,
      cloth: 60,
      housing: 36,
      salt: 12,
      fiber: 50,
      books: 10,
      paper: 20,
      pottery: 18,
      clay: 8,
      leather: 9,
      planks: 28,
      arms: 4,
      transport: 18,
      ships: 8,
      ironOre: 24,
      copper: 6,
      steel: 40,
      coal: 40,
    }
    if (machine)
      Object.assign(startup, {
        machinery: 50,
        fertilizer: 70,
        oil: 120,
        fuel: 90,
        coal: 130,
        chemicals: 40,
        medicine: 20,
        herbs: 30,
        silicon: 15,
        electronics: 35,
        solar: 8,
        glass: 40,
        aluminum: 6,
        cement: 35,
      })
    for (const [k, v] of Object.entries(startup)) s.stock[k] = v * n
    if (east || west) {
      s.price.food = west ? 1400 : 700
      s.price.tools = west ? 2200 : 4000
      s.stock.tools = west ? 2000000 + n * 39 : n * 4
      s.stock.transport = 400000
      s.stock.timber = west ? n * 420 : n * 8
      s.price.timber = west ? 650 : 1850
      s.foodContract = east
      s.toolContract = west
      s.reserveTools = east ? 104 : 35
    }
  }
  factors(w, s, p)
}
export function initFinance(p: Polity, n: number) {
  p.policy = {
    ...spec.policy,
    corruption: 0.08,
    tolerance: 0.6,
    stance: 'balanced',
    ownership: p.kind === 'band' ? 'shared' : 'private',
    automationCap: 0.99,
    ...p.policy,
  }
  p.treasury = p.treasury || (p.kind === 'state' ? 1000 * n : 0)
  p.bonds = []
  p.debt = 0
  p.taxReceipts = 0
  p.taxHistory = []
  p.welfarePaid = 0
  p.welfareBudget = 0
  p.educationPaid = 0
  p.soldierPay = 0
  p.defaultUntil = 0
}
export function cashTotal(w: World) {
  let sum = 0
  for (const s of w.cities) {
    sum += money(s.cash, s.name + '企业')
    for (const g of s.groups) sum += money(g.cash, s.name + '家庭')
  }
  for (const p of w.polities) sum += money(p.treasury, p.name + '国库')
  return money(sum, '全球现金')
}
export function getAccount(s: Settlement, key: string) {
  if (!s.ledger[key])
    s.ledger[key] = {
      opening: s.stock[key] || 0,
      produced: 0,
      imports: 0,
      exports: 0,
      input: 0,
      consumed: 0,
      installed: 0,
      loss: 0,
      closing: 0,
      demand: 0,
      supply: 0,
      price: s.price[key],
      nextPrice: s.price[key],
      needed: 0,
      ordered: 0,
      military: 0,
      transport: 0,
      project: 0,
      target: 0,
      free: 0,
    }
  return s.ledger[key]
}
export function collect(w: World, s: Settlement, key: string, q: number) {
  const list = regionIds(s)
  let left = q
  for (const id of list) {
    const r = w.regions[id - 1]
    if (!r || (r.polity && r.polity !== s.polity)) continue
    const n = Math.min(r.resources[key] || 0, left)
    if (n > 0) {
      r.resources[key]! -= n
      r.extraction ??= {}
      if (r.extractionDay !== w.day) {
        r.extraction = {}
        r.extractionDay = w.day
      }
      r.extraction[key] = (r.extraction[key] || 0) + n
      left -= n
      if (!left) break
    }
  }
  if (left > 0) throw Error('SIM_INVALID ' + s.id + ' 资源 ' + key)
}
