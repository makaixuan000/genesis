import { clip, emit, fixed, nextId, type Route, type World, type Settlement, type Row } from '../state'
import { pathfind } from '../geo'
import { getAccount, known, owner, losses, sharing } from './base'
import { affordable, invoice, times } from './math'

const relationKey = (a: number, b: number) => Math.min(a, b) + ':' + Math.max(a, b)
function routeKey(a: number, b: number, sea: boolean) {
  return relationKey(a, b) + (sea ? 'S' : 'L')
}
function topology(w: World) {
  const width = w.map.width
  const step = Math.max(2, Math.floor(width / Math.sqrt(Math.max(16, w.cities.length * 2))))
  const bands = Math.ceil(width / step)
  const buckets = new Map<number, Settlement[]>()
  const active = w.cities.filter((s) => s.n > 0)
  const index = (s: Settlement) =>
    [Math.floor((s.tile % width) / step), Math.floor(Math.floor(s.tile / width) / step)] as const
  for (const s of active) {
    const [x, y] = index(s),
      k = x + y * bands
    if (!buckets.has(k)) buckets.set(k, [])
    buckets.get(k)!.push(s)
  }
  const old = new Map(w.routes.map((r) => [routeKey(r.a, r.b, r.sea), r]))
  // Connected components prune impossible searches, particularly across open ocean.
  const components = new Int32Array(w.regions.length + 1)
  for (const i of w.regions)
    if (!components[i.id]) {
      const q = [i]
      components[i.id] = i.id
      while (q.length) {
        const a = q.pop()!
        for (const id of a.neighbors)
          if (id && !components[id] && w.regions[id - 1]) {
            components[id] = i.id
            q.push(w.regions[id - 1]!)
          }
      }
    }
  const used = new Set<string>()
  const fresh: Route[] = []
  function link(from: Settlement, to: Settlement, sea: boolean) {
    const a = from.id < to.id ? from : to,
      b = from.id < to.id ? to : from
    if (!sea && components[a.region] !== components[b.region]) return
    const key = routeKey(a.id, b.id, sea)
    if (used.has(key)) return
    used.add(key)
    const previous = old.get(key)
    const fast = a.infra >= 0.15 && b.infra >= 0.15
    const same =
      previous &&
      previous.revision === w.map.revision &&
      previous.fast === fast &&
      previous.at === a.tile &&
      previous.bt === b.tile
    const pair = same ? previous : pathfind(w, a, b, sea)
    if (!pair) return
    const route =
      previous ||
      ({
        id: nextId(w, 'route'),
        a: a.id,
        b: b.id,
        sea,
        cap: 0,
        used: 0,
        shipments: [],
        blocked: '',
      } as unknown as Route)
    route.cost = pair.cost
    route.path = pair.path
    route.fast = fast
    route.revision = w.map.revision || 0
    route.at = a.tile
    route.bt = b.tile
    const through = new Set<number>()
    route.deep = sea && pair.cost > 60
    if (w.map.region) for (const i of pair.path) if (w.map.region[i]) through.add(w.map.region[i])
    route.through = Array.from(through)
    fresh.push(route)
  }
  for (const s of active) {
    const [x, y] = index(s)
    const pool: { city: Settlement; d: number }[] = []
    const reach = active.length <= 32 ? 2 : 1
    const visited = new Set<number>()
    for (let dx = -reach; dx <= reach; dx++)
      for (let dy = -reach; dy <= reach; dy++) {
        const key = ((x + dx + bands) % bands) + (y + dy) * bands
        if (visited.has(key)) continue
        visited.add(key)
        for (const c of buckets.get(key) || []) {
          if (c.id === s.id) continue
          const xt = Math.abs((s.tile % width) - (c.tile % width))
          const yt = Math.abs(Math.floor(s.tile / width) - Math.floor(c.tile / width))
          const d = Math.min(xt, width - xt) ** 2 + yt ** 2
          if (d <= (width / 3) ** 2 || (s.port && c.port)) pool.push({ city: c, d })
        }
      }
    pool.sort((i, j) => i.d - j.d || i.city.id - j.city.id)
    // The sparse graph is independent of prices. A closed harbour keeps its physical route.
    for (const { city } of pool.slice(0, active.length > 120 ? 4 : 6)) link(s, city, false)
    if (s.port) for (const { city } of pool.filter((u) => u.city.port).slice(0, 5)) link(s, city, true)
  }
  w.routes = fresh.sort((a, b) => a.id - b.id)
  w.routeDirty = false
  sharing(w)
}
function refusal(w: World, r: Route, pairs: Map<string, Row>) {
  const a = w.cities[r.a - 1]!,
    b = w.cities[r.b - 1]!
  if (!a?.n || !b?.n) return '一端无人'
  const x = owner(w, a),
    y = owner(w, b)
  if (r.sea) {
    if (!a.port || !b.port) return '码头缺失'
    if (!a.open || !b.open) return '人为封港'
    if (a.blockade || b.blockade) return '战时封锁'
    if (!known(x, 'sailing') || !known(y, 'sailing')) return '缺近海帆船'
    if (r.cost > 40 * (1 + Math.min(x.mod.reach || 0, y.mod.reach || 0))) return '超出航程'
    if (r.deep && (!known(x, 'ocean') || !known(y, 'ocean'))) return '需远洋导航'
  }
  if (a.polity !== b.polity) {
    if (!x.policy.tradeOpen || !y.policy.tradeOpen) return '贸易关闭'
    const rel = pairs.get(relationKey(a.polity, b.polity))
    if (rel?.war) return '交战'
    if (rel?.embargo) return '禁运'
  }
  for (const id of r.through || []) {
    const region = w.regions[id - 1]
    if (!region) continue
    if (region.fireUntil >= w.day && region.fireUntil > 0) return '山火阻断'
    const other = region.polity
    if (
      other &&
      other !== a.polity &&
      other !== b.polity &&
      !pairs.get(relationKey(other, a.polity))?.trade &&
      !pairs.get(relationKey(other, b.polity))?.trade
    )
      return '缺少过境权'
  }
  return ''
}
export function refreshRoutes(w: World, force = false) {
  const stamp =
    (w.map.revision || 0) +
    '/' +
    w.cities
      .map((c) => (c.n ? c.tile + ':' + Number(c.infra >= 0.15) + ':' + Number(!!c.port) : '-'))
      .join(',')
  if (force || w.routeDirty || w.roadVersion !== stamp) {
    topology(w)
    w.roadVersion = stamp
  }
  const pairs = new Map<string, Row>()
  for (const r of w.relations) pairs.set(relationKey(r.a, r.b), r)
  for (const r of w.routes) {
    const a = w.cities[r.a - 1]!,
      b = w.cities[r.b - 1]!
    const old = r.blocked
    r.blocked = refusal(w, r, pairs)
    r.treaty = !!pairs.get(relationKey(a.polity, b.polity))?.trade
    r.baseCap = r.blocked
      ? 0
      : times(Math.min(a.n, b.n) * 1000, 0.025 + 0.2 * Math.min(a.infra, b.infra) + (r.sea ? 0.25 : 0))
    if (!w.day) r.cap = r.baseCap
    if (!old && r.blocked && r.used > 0 && w.day) {
      r.cutEvent = emit(w, 'routeBlocked', {
        route: r.id,
        settlement: a.id,
        polity: a.polity,
        region: a.region,
        nameAtTime: a.name,
        reason: r.blocked,
        before: r.used,
        after: 0,
        severity: 1,
      })
    }
  }
}
type Deal = {
  r: Route
  s: Settlement
  b: Settlement
  k: string
  priority: number
  margin: number
  f: number
  tariff: number
  max: number
}
function priority(k: string, b: Settlement) {
  if (k === 'food') return b.stock.food! < b.n * 1000 ? 0 : 1
  if (k === 'medicine') return 2
  return ['luxury', 'media', 'books', 'pottery'].includes(k) ? 4 : 3
}
function ask(w: World, r: Route, s: Settlement, b: Settlement, list: Deal[], ordered: string[]) {
  if (!ordered.length) return
  const p = owner(w, b),
    q = owner(w, s)
  const f = fixed(clip((0.005 * r.cost * q.mod.freight!) / (1 + Math.min(s.infra, b.infra)), 0, 0.6))
  const tariff = p.id === q.id ? 0 : p.policy.tariffRate * (r.treaty ? 0.5 : 1)
  for (const k of ordered) {
    if (!(b.cash > 0)) break
    const margin = b.price[k]! - s.price[k]! * (1 + f + tariff)
    if (margin <= 0) continue
    s.exportsRequested[k] = Math.max(s.exportsRequested[k] || 0, b.ledger[k].ordered)
    const stock = s.stock[k]!
    if (!(stock > 0)) continue
    const reserve =
      k === 'food'
        ? s.n * 3000
        : k === 'tools'
          ? s.n * 35
          : k === 'timber' && s.toolContract
            ? s.n * 15
            : (s.ledger[k]?.target || 0) + (s.ledger[k]?.needed || 0)
    if (stock <= reserve) continue
    list.push({ r, s, b, k, priority: priority(k, b), f, tariff, margin: fixed(margin), max: reserve })
  }
}
export function trade(w: World) {
  refreshRoutes(w)
  const choices: Deal[] = []
  const orders = w.cities.map((c) =>
    c.n
      ? Object.keys(c.ledger)
          .filter((k) => c.ledger[k].ordered > 0 && losses[k] !== 1000)
          .sort()
      : [],
  )
  for (const c of w.cities) {
    c.importsDue = 0
    c.tradeTax = 0
    c.exportTotal = 0
    c.importTotal = 0
    c.freightIncome = 0
  }
  for (const r of w.routes) {
    r.shipments = []
    r.used = 0
    r.cap = r.baseCap
    if (r.blocked) continue
    const a = w.cities[r.a - 1]!,
      b = w.cities[r.b - 1]!
    ask(w, r, a, b, choices, orders[b.id - 1]!)
    ask(w, r, b, a, choices, orders[a.id - 1]!)
  }
  choices.sort(
    (x, y) =>
      x.priority - y.priority ||
      y.margin - x.margin ||
      x.s.id - y.s.id ||
      x.b.id - y.b.id ||
      (x.k < y.k ? -1 : x.k > y.k ? 1 : x.r.id - y.r.id),
  )
  for (const deal of choices) {
    const { r, s, b, k, f, tariff } = deal
    const ledger = getAccount(b, k)
    const capacity = r.cap - r.used + (k === 'transport' ? 0 : s.stock.transport! * 10)
    const qty = Math.min(s.stock[k]! - deal.max, ledger.ordered - ledger.imports, capacity)
    if (!(qty > 0)) continue
    const bill = affordable(qty, b.cash, s.price[k]!, f, tariff)
    if (!bill.qty || bill.total > Math.floor((bill.qty * b.price[k]!) / 1000)) continue
    const extra = Math.max(0, bill.qty + r.used - r.cap)
    if (extra) {
      const units = Math.ceil(extra / 10)
      getAccount(s, 'transport').transport += units
      s.stock.transport! -= units
      r.cap += 10 * units
    }
    r.used += bill.qty
    const account = getAccount(s, k)
    account.exports += bill.qty
    ledger.imports += bill.qty
    s.stock[k]! -= bill.qty
    b.stock[k]! += bill.qty
    s.cash += bill.amount
    b.cash -= bill.total
    s.exportTotal += bill.amount
    b.importTotal += bill.total
    if (k === 'food') {
      b.foodArrived += bill.qty
      b.importsDue += bill.total
    }
    const carrier = s.groups.find((g) => g.n && g.role === '商贸') || s.groups.find((g) => g.n)!
    carrier.cash += bill.shipping
    carrier.freight += bill.shipping
    s.freightIncome += bill.shipping
    const gov = owner(w, b)
    gov.treasury += bill.tariff
    b.tradeTax += bill.tariff
    r.shipments.push({ from: s.id, to: b.id, good: k, ...bill })
    if (r.sea && !(r.lastSea > 0)) {
      r.lastSea = w.day
      emit(w, 'seaTrade', {
        route: r.id,
        settlement: s.id,
        polity: s.polity,
        region: s.region,
        nameAtTime: s.name,
        reason: r.deep ? '跨洋商路首次成交' : '近海商路首次成交',
        before: 0,
        after: bill.qty,
        to: b.id,
        good: k,
        deep: !!r.deep,
        severity: 1,
      })
    }
  }
  for (const c of w.cities) if (c.n > 0) c.importsDue = Math.max(0, c.importsDue - c.exportTotal)
}
