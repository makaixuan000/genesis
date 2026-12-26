import { alive, clip, fixed, type World, type Settlement, type Polity, type Row } from '../state'
import { mean, pair, population, skill, socialEvent } from './common'
import { pact } from './war'

// One pass over sparse links. Inland centres out of contact retain their last
// historical intelligence, but cannot propose trade or launch an expedition.
export function links(w: World, cities: Settlement[][]) {
  w.capitalDistance = {}
  const index = new Map<number, Row>()
  const id = (a: number, b: number) => Math.min(a, b) * 1000000 + Math.max(a, b)
  for (const r of w.relations) {
    index.set(id(r.a, r.b), r)
    r.sentA = r.sentB = r.contact = r.exchange = 0
    r.reachable = false
  }
  for (const edge of w.routes) {
    const a = w.cities[edge.a - 1]!,
      b = w.cities[edge.b - 1]!
    if (!a?.n || !b?.n) continue
    const p = w.polities[a.polity - 1]!,
      q = w.polities[b.polity - 1]!
    if (a.polity === b.polity) {
      if (!edge.blocked) {
        if (p.capital === a.id)
          w.capitalDistance[b.id] = Math.min(w.capitalDistance[b.id] ?? edge.cost, edge.cost)
        if (p.capital === b.id)
          w.capitalDistance[a.id] = Math.min(w.capitalDistance[a.id] ?? edge.cost, edge.cost)
      }
      continue
    }
    if (edge.blocked && !['交战', '禁运', '贸易关闭', '人为封港'].includes(edge.blocked)) continue
    const k = id(p.id, q.id)
    let r = index.get(k)
    if (!r) {
      r = pair(w, p.id, q.id)!
      r.sentA = r.sentB = r.exchange = 0
      index.set(k, r)
    }
    r.reachable = true
    r.lastContact = w.day
    if (edge.used > 0)
      for (const invoice of edge.shipments) {
        if (w.cities[invoice.from - 1]?.polity === r.a) r.sentA += invoice.amount
        else r.sentB += invoice.amount
      }
    r.exchange = Math.max(r.exchange, Number(!!a.migration && a.migration * b.migration < 0))
  }
  for (const p of w.polities)
    if (alive(p)) {
      const loc = cities[p.id - 1]!
      const n = population(loc)
      if (!n) continue
      p.n = n
      p.ration = mean(loc, 'coverage')
      p.reserves = fixed(loc.reduce((s, c) => s + (c.stock.food || 0), 0) / (n * 1000))
      p.shortage = fixed(clip(Math.max(1 - p.ration, 1 - p.reserves)))
      p.needsMetal = loc.some((c) => c.shortfalls?.ironOre > 0 || c.shortfalls?.copper > 0)
      // A would-be expedition needs both provisions and equipment. Otherwise
      // repeated calls to arms can spend generations marching without a battle.
      const gear = p.tech.includes('metallurgy') ? 'arms' : 'tools'
      p.supplied = loc.some((c) => {
        const levy = Math.floor(c.n * 0.08)
        return levy > 0 && c.stock.food! >= 450 * levy && c.arsenal + c.stock[gear]! >= 30 * levy
      })
      p.strength = loc.reduce((s, c) => s + (c.army || 0), 0)
      p.suppliers = 0
    }
  for (const r of w.relations) {
    const p = w.polities[r.a - 1]!,
      q = w.polities[r.b - 1]!
    if (!alive(p) || !alive(q)) continue
    r.contact = clip(Number(r.trade || r.alliance) + Number(r.sentA + r.sentB > 0) + r.exchange, 0, 2)
    if (r.sentA > 0) q.suppliers++
    if (r.sentB > 0) p.suppliers++
  }
}
function foreign(w: World, p: Polity, q: Polity, r: Row) {
  const grudge = clip(1 - (w.day - r.harm) / 3600)
  const proceeds = r.a === p.id ? r.sentA : r.sentB
  const incoming = r.a === p.id ? r.sentB : r.sentA
  const complement = clip(0.5 * Math.abs(p.reserves - q.reserves) + 0.5 * Number(!!incoming || !!proceeds))
  const gain = clip(
    Math.max(p.shortage * clip(q.reserves - 1), Number(p.needsMetal && !q.needsMetal), complement * 0.6),
  )
  const trade = clip(
    0.55 * Math.max(gain, Number(incoming > 0)) + (0.3 * (r.rho + 1)) / 2 + 0.15 * complement,
  )
  const risk = Number((!!p.war && !!q.war) || r.dispute > 0.7)
  const defense = clip(0.5 * risk + (0.4 * (r.rho + 1)) / 2 + 0.1 * Number(r.trade))
  const embargo = 0.55 * grudge + 0.45 * clip((p.suppliers - 1) / Math.max(p.suppliers, 1))
  const stance = p.policy.stance === 'peace' ? -0.1 : p.policy.stance === 'expansion' ? 0.1 : 0
  const strength = Math.max(p.strength, p.intent === q.id ? p.n * 0.08 : p.n * 0.03)
  const opponent = Math.max(q.strength, q.n * 0.03)
  const chance = strength / Math.max(1, strength + opponent)
  const opposition = 1 - (p.lastCouncil?.support || 0)
  const attack = fixed(
    0.23 * gain +
      0.17 * r.dispute +
      0.22 * chance +
      0.12 * skill(w, p, 'ambition') +
      0.26 * w.rules.aggression -
      0.24 * clip(1 - p.reserves / 2) -
      0.16 * opposition -
      0.2 * Number(!!q.defended) +
      stance,
  )
  const canAttack =
    w.rules.warAllowed &&
    w.rules.aggression > 0 &&
    p.supplied &&
    !p.war &&
    !r.trade &&
    !r.alliance &&
    w.day >= r.truce &&
    (p.n >= 500 || p.tech.includes('agriculture')) &&
    (gain > 0.55 || r.dispute > 0.6)
  return { trade: fixed(trade), defense: fixed(defense), embargo: fixed(embargo), attack, canAttack }
}
export function diplomaticChoices(w: World, cities: Settlement[][]) {
  const proposals: Row[][] = w.polities.map(() => [])
  const propose = (p: Polity, q: Polity, name: string, kind: string, score: number) =>
    proposals[p.id - 1]!.push({ target: q.id, name, kind, score })
  for (const p of w.polities) p.defended = false
  for (const r of w.relations)
    if (r.alliance) w.polities[r.a - 1]!.defended = w.polities[r.b - 1]!.defended = true
  for (const r of w.relations) {
    const a = w.polities[r.a - 1]!,
      b = w.polities[r.b - 1]!
    if (!alive(a) || !alive(b) || !a.n || !b.n || !r.reachable) continue
    const near = Number(a.culture === b.culture)
    const mutual = (2 * Math.min(r.sentA, r.sentB)) / Math.max(1, r.sentA + r.sentB)
    const trust =
      ((a.mod.trust || 0) + (b.mod.trust || 0)) / 2 +
      0.025 * (skill(w, a, 'diplomacy') + skill(w, b, 'diplomacy'))
    const grudge = clip(1 - (w.day - r.harm) / 3600)
    const dispute = clip(
      Math.max(
        a.shortage * clip(b.reserves - 1),
        b.shortage * clip(a.reserves - 1),
        Number(r.embargo),
        Number(a.needsMetal !== b.needsMetal) * 0.5,
      ),
    )
    const target = clip(
      0.3 * near +
        0.35 * mutual +
        0.2 * Number(r.trade || r.alliance) +
        trust -
        0.45 * dispute -
        0.5 * grudge,
      -1,
      1,
    )
    r.dispute = fixed(dispute)
    r.goal = fixed(target)
    r.rho = fixed(0.9 * r.rho + 0.1 * target)
    r.near = r.rho > 0.6 ? r.near + 1 : 0
    r.acceptA = 0.6 * a.cohesion + 0.4 * r.rho > 0.55
    r.acceptB = 0.6 * b.cohesion + 0.4 * r.rho > 0.55
    if (r.war) continue
    const x = foreign(w, a, b, r),
      y = foreign(w, b, a, r)
    if (!r.trade && r.rho > 0 && x.trade >= 0.55 && y.trade >= 0.55) {
      propose(a, b, '通商', 'establishTrade', x.trade)
      propose(b, a, '通商', 'establishTrade', y.trade)
    }
    if (!r.alliance && r.rho > 0.45 && x.defense >= 0.55 && y.defense >= 0.55) {
      propose(a, b, '共同防御', 'alliance', x.defense)
      propose(b, a, '共同防御', 'alliance', y.defense)
    }
    if (!r.embargo && r.rho < -0.3) {
      if (x.embargo >= 0.55) propose(a, b, '禁运', 'embargo', x.embargo)
      if (y.embargo >= 0.55) propose(b, a, '禁运', 'embargo', y.embargo)
    }
    if (x.canAttack && x.attack > 0.57) propose(a, b, '争夺边地', 'war', x.attack)
    if (y.canAttack && y.attack > 0.57) propose(b, a, '争夺边地', 'war', y.attack)
  }
  const chosen = new Map<number, Row>()
  for (const p of w.polities)
    if (alive(p) && p.lastCouncil) {
      const options = proposals[p.id - 1]!
      options.sort((a, b) => b.score - a.score || a.target - b.target || (a.kind < b.kind ? -1 : 1))
      p.lastCouncil.foreign = options
      if (options[0]) chosen.set(p.id, options[0])
      if (options[0]?.kind !== 'war') {
        p.intent = 0
        if (!p.war)
          for (const c of cities[p.id - 1]!)
            if (!c.war)
              c.army =
                p.kind === 'state' && w.rules.warAllowed
                  ? Math.floor(
                      0.03 *
                        c.n *
                        clip(p.policy.militaryShare / 0.15) *
                        clip((p.treasury || 0) / Math.max(1, p.n * 200)),
                    )
                  : 0
      }
    }
  const busy = new Set<number>()
  const ranked = Array.from(chosen.entries()).sort(
    (a, b) => a[1].target - b[1].target || b[1].score - a[1].score || a[0] - b[0],
  )
  for (const [id, action] of ranked) {
    if (busy.has(id) || busy.has(action.target)) continue
    const p = w.polities[id - 1]!,
      q = w.polities[action.target - 1]!
    if (action.kind === 'war' && p.intent !== q.id) {
      p.intent = q.id
      for (const c of cities[p.id - 1]!) c.army = Math.floor(c.n * 0.08)
      socialEvent(w, p, 'tension', '争夺边地的动议得分超过 0.57，开始动员', {
        before: 0.57,
        after: action.score,
        target: q.id,
        severity: 2,
      })
      continue
    }
    if (['establishTrade', 'alliance'].includes(action.kind)) {
      const inverse = chosen.get(q.id)
      if (!inverse || inverse.target !== id || inverse.kind !== action.kind) continue
    }
    try {
      pact(w, p, q, action.kind, false)
      busy.add(id)
      busy.add(q.id)
      p.intent = 0
    } catch (err) {
      p.lastCouncil.blocked = String(err)
      p.intent = 0
    }
  }
}
