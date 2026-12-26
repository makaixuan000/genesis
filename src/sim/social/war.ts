import { alive, clip, fixed, nextId, type World, type Polity, type Settlement, type Row } from '../state'
import { pathfind } from '../geo'
import { pair, skill, socialEvent, towns, population, removeLives } from './common'
import { participant } from './people'

interface Journey {
  a: Settlement
  b: Settlement
  path: number[]
  cost: number
  sea: boolean
}
const key = (a: number, b: number) => Math.min(a, b) + ':' + Math.max(a, b)
const reason: Record<string, string> = {
  establishTrade: '通商协定',
  alliance: '共同防御',
  embargo: '禁运',
  peace: '停战',
  war: '开战',
  cancel: '毁约',
}
function permitted(
  w: World,
  a: Settlement,
  b: Settlement,
  sea: boolean,
  path: number[],
  cost: number,
  war = false,
) {
  const p = w.polities[a.polity - 1]!
  if (
    sea &&
    (!a.open ||
      !b.open ||
      !a.port ||
      !b.port ||
      !p.tech.includes('sailing') ||
      cost > 40 * (1 + p.mod.reach!))
  )
    return false
  if (sea && war && a.stock.ships! < 1000) return false
  for (const i of path) {
    const r = w.regions[w.map.region[i] - 1]
    if (!r) continue
    if (r.fireUntil >= w.day && r.fireUntil > 0) return false
    if (
      r.polity &&
      r.polity !== a.polity &&
      r.polity !== b.polity &&
      !pair(w, a.polity, r.polity, false)?.trade
    )
      return false
  }
  return true
}
function journey(w: World, p: Polity, q: Polity, war = false) {
  const options: Journey[] = []
  for (const r of w.routes) {
    let a = w.cities[r.a - 1]!,
      b = w.cities[r.b - 1]!
    if (!a?.n || !b?.n) continue
    if (a.polity === q.id) [a, b] = [b, a]
    if (a.polity !== p.id || b.polity !== q.id) continue
    if (war && (a.n < 13 || a.war || b.war)) continue
    if (!permitted(w, a, b, r.sea, r.path, r.cost, war)) continue
    options.push({
      a,
      b,
      sea: r.sea,
      cost: r.cost,
      path: a.id === r.a ? r.path.slice() : r.path.slice().reverse(),
    })
  }
  if (!options.length) {
    const a = w.cities[p.capital - 1]!,
      b = w.cities[q.capital - 1]!
    if (!a?.n || !b?.n || (war && (a.war || b.war))) return null
    for (const sea of [false, true]) {
      const path = pathfind(w, a, b, sea)
      if (path && permitted(w, a, b, sea, path.path, path.cost, war)) options.push({ a, b, sea, ...path })
    }
  }
  return options.sort((a, b) => a.cost - b.cost || a.a.id - b.a.id || a.b.id - b.b.id)[0] || null
}
function mobilize(c: Settlement, p: Polity, full: boolean) {
  const fraction = full ? 0.08 : p.kind === 'state' ? 0.03 * clip(p.policy.militaryShare / 0.15) : 0
  c.army = Math.floor(c.n * fraction)
}
function declare(w: World, p: Polity, q: Polity, rel: Row, aid = false, forced = false) {
  if (!w.rules.warAllowed) throw Error('世界已关闭战争')
  if (rel.war || w.day < rel.truce || w.wars.some((x) => alive(x) && x.a === p.id))
    throw Error('已处于战争或停战期')
  const n = population(towns(w, p)),
    m = population(towns(w, q))
  if (n < 500 && !p.tech.includes('agriculture')) throw Error('尚无农业且人口不足 500，无法征募')
  const path = journey(w, p, q, true)
  if (!path) throw Error('没有可供军队通行的路径或船舶')
  const { a, b } = path
  if (a.n < 13 || a.stock.food! < Math.ceil(0.15 * Math.floor(a.n * 0.08) * 1000))
    throw Error('出发地兵力或口粮不足')
  mobilize(a, p, true)
  mobilize(b, q, true)
  const attack = a.army,
    defense = b.army
  if (path.sea) a.stock.ships! -= 1000
  const war: Row = {
    id: nextId(w, 'war'),
    a: p.id,
    b: q.id,
    cityA: a.id,
    cityB: b.id,
    region: b.region,
    start: w.day,
    path: path.path,
    cost: path.cost,
    sea: path.sea,
    revision: w.map.revision || 0,
    position: a.tile,
    moved: 0,
    months: 0,
    stall: 0,
    progress: 0,
    occupied: false,
    lossA: 0,
    lossB: 0,
    aid,
    baseA: n,
    baseB: m,
    initialA: attack,
    initialB: defense,
    moraleA: 0.7,
    moraleB: 0.7,
    carryA: 0,
    carryB: 0,
    hungerA: 0,
    hungerB: 0,
    supplyA: 1,
    supplyB: 1,
  }
  w.wars.push(war)
  w.activeWars.push(war.id)
  rel.war = true
  if (rel.alliance || rel.trade) rel.rho = Math.max(-1, rel.rho - 0.4)
  rel.alliance = rel.trade = false
  rel.harm = w.day
  a.war = b.war = p.war = q.war = true
  war.event = socialEvent(
    w,
    p,
    'war',
    (forced ? '玩家干预' : aid ? '防约援军' : '连续两季动员') + ' · 向' + q.name + '宣战，目标' + b.name,
    {
      target: q.id,
      settlement: b.id,
      person: p.leader,
      before: attack,
      after: defense,
      war: war.id,
      severity: 3,
    },
  )
  participant(w, p.leader, war.event)
  if (aid) return
  const allies = w.relations.filter((r) => r.alliance && (r.a === q.id || r.b === q.id)).slice()
  for (const ally of allies) {
    const s = w.polities[(ally.a === q.id ? ally.b : ally.a) - 1]!
    if (!alive(s) || s === p) continue
    try {
      declare(w, s, p, pair(w, s.id, p.id)!, true)
    } catch {
      ally.rho = fixed(Math.max(-1, ally.rho - 0.4))
      ally.alliance = false
      socialEvent(w, s, 'pact', '无法派出援军，防约失效', {
        target: q.id,
        before: '防约',
        after: '失效',
        parents: [war.event],
      })
    }
  }
}
export function handOver(w: World, c: Settlement, to: Polity) {
  const former = c.polity
  c.polity = to.id
  c.defection = c.protestQuarters = c.refusals = 0
  for (const id of c.hinterland || [c.region]) {
    const r = w.regions[id - 1]
    if (r && r.polity === former) {
      r.polity = to.id
      r.changed = w.day
      r.occupier = 0
    }
  }
  w.routeDirty = true
}
function finish(w: World, war: Row, why: string, cede = false) {
  if (!alive(war)) return
  const p = w.polities[war.a - 1]!,
    q = w.polities[war.b - 1]!
  const a = w.cities[war.cityA - 1]!,
    b = w.cities[war.cityB - 1]!
  const r = pair(w, p.id, q.id)!
  war.dead = w.day
  w.activeWars = w.activeWars.filter((id: number) => id !== war.id)
  r.war = false
  r.truce = w.day + 1800
  for (const c of [a, b])
    if (c) {
      c.blockade = false
      c.war = false
      c.army = 0
    }
  const region = w.regions[war.region - 1]
  if (region) region.occupier = 0
  const transfer = cede && war.occupied && alive(p) && b?.n && b.polity === q.id
  if (transfer) handOver(w, b, p)
  for (const v of [p, q])
    v.war = w.activeWars.some((id: number) => {
      const active = w.wars[id - 1]!
      return active.a === v.id || active.b === v.id
    })
  socialEvent(w, p, 'peace', why + ' · ' + (transfer ? b.name + '转交' + p.name : '无领土变更'), {
    target: q.id,
    war: war.id,
    before: q.name,
    after: transfer ? p.name : q.name,
    settlement: b?.id || 0,
    deaths: war.lossA + war.lossB,
    severity: 3,
    parents: [war.event],
  })
}
export function peaceAll(w: World, id = 0) {
  for (const i of [...w.activeWars] as number[]) {
    const war = w.wars[i - 1]!
    if (!id || war.a === id || war.b === id) finish(w, war, id ? '主权变动，遣返军队' : '关闭战争，遣返军队')
  }
  if (!id) {
    for (const c of w.cities) {
      c.army = 0
      c.blockade = c.war = false
    }
    for (const p of w.polities) p.war = false
  }
}
export function pact(w: World, p: Polity, q: Polity, kind: string, forced = true) {
  if (p.id === q.id || !Object.hasOwn(reason, kind)) throw Error('无效外交对象或条约类型')
  const r = pair(w, p.id, q.id)!
  if (kind === 'war') {
    declare(w, p, q, r, false, forced)
    return
  }
  if (kind === 'peace') {
    for (const id of [...w.activeWars] as number[]) {
      const t = w.wars[id - 1]!
      if (key(t.a, t.b) === key(p.id, q.id)) finish(w, t, '双方停战')
    }
    r.truce = w.day + 1800
  } else if (kind === 'cancel') {
    if (!r.trade && !r.alliance && !r.embargo) throw Error('当前无可解除的条约')
    r.trade = r.alliance = r.embargo = false
    r.rho = fixed(Math.max(-1, r.rho - 0.4))
    r.harm = w.day
  } else {
    if (r.war) throw Error('先结束交战再签订条约')
    if (forced && !journey(w, p, q)) throw Error('双方无可通行的路径')
    const field = kind === 'establishTrade' ? 'trade' : kind
    if (field === 'embargo') {
      r.trade = r.alliance = false
      r.harm = w.day
    } else r.embargo = false
    r[field] = true
    r[field + 'Until'] = w.day + 1800
    w.nextPact = Math.min(w.nextPact, w.day + 1801)
  }
  r.lastContact = w.day
  socialEvent(w, p, 'pact', (forced ? '玩家促成' : '议事通过') + ' · 与' + q.name + '达成' + reason[kind], {
    target: q.id,
    kind,
    before: r.rho,
    after: reason[kind],
    person: p.leader,
  })
}
export function travel(w: World) {
  if (w.day >= w.nextPact) {
    w.nextPact = Number.MAX_SAFE_INTEGER
    for (const r of w.relations)
      for (const f of ['trade', 'alliance', 'embargo'])
        if (r[f]) {
          if (w.day > r[f + 'Until']) {
            r[f] = false
            continue
          }
          w.nextPact = Math.min(w.nextPact, r[f + 'Until'] + 1)
        }
  }
  for (const id of w.activeWars as number[]) {
    const war = w.wars[id - 1]!
    if (war.moved >= war.cost) continue
    const a = w.cities[war.cityA - 1]!,
      b = w.cities[war.cityB - 1]!
    if (!a?.n || !b?.n || (w.map.revision || 0) !== war.revision || (war.sea && (!a.open || !b.open))) {
      finish(w, war, '路径失效，撤回驻地')
      continue
    }
    war.moved = Math.min(war.cost, war.moved + 1)
    war.position = war.path[Math.floor(((war.path.length - 1) * war.moved) / Math.max(0.001, war.cost))]
    if (war.sea && war.moved >= war.cost) b.blockade = true
  }
}
function supply(c: Settlement, p: Polity, reachable: boolean) {
  if (!reachable || !c.army) return 0
  const gear = p.tech.includes('metallurgy') ? 'arms' : 'tools'
  const quota = c.army * 10,
    meals = c.army * 150
  const need = Math.min(meals, c.stock.food!)
  const arsenal = Math.min(c.arsenal || 0, quota)
  const equip = Math.min(quota - arsenal, c.stock[gear]!)
  c.stock.food! -= need
  c.stock[gear]! -= equip
  c.arsenal -= arsenal
  c.militaryUse = { food: need, [gear]: equip, arsenal }
  return fixed(Math.min(need / meals, (arsenal + equip) / quota))
}
function duel(w: World, war: Row) {
  const p = w.polities[war.a - 1]!,
    q = w.polities[war.b - 1]!
  const a = w.cities[war.cityA - 1]!,
    b = w.cities[war.cityB - 1]!
  if (!a?.n || !b?.n || a.polity !== p.id || b.polity !== q.id) {
    finish(w, war, '目标消失')
    return
  }
  a.army = Math.min(a.army, Math.floor(a.n * 0.08))
  b.army = Math.min(b.army, Math.floor(b.n * 0.08))
  war.months++
  const reach = permitted(w, a, b, war.sea, war.path, war.cost)
  war.supplyA = supply(a, p, reach)
  war.supplyB = supply(b, q, true)
  war.hungerA = war.supplyA > 0 ? 0 : war.hungerA + 1
  war.hungerB = war.supplyB > 0 ? 0 : war.hungerB + 1
  if (war.hungerA >= 3 || war.hungerB >= 3 || war.months >= 96) {
    war.end = '补给告罄或达到停战时限'
    return
  }
  if (war.moved < war.cost) return
  const m = w.map
  const defense =
    (m.heightMap[b.tile] >= 1800
      ? 1.35
      : m.river[b.tile] > 0 && m.heightMap[m.flow[b.tile]] <= 0
        ? 1.15
        : 1) *
    (1 + q.mod.defense!)
  const power = (c: Settlement, p: Polity, morale: number, supply: number) =>
    c.army *
    (0.55 + 0.45 * morale) *
    (0.4 + 0.6 * supply) *
    (1 + p.mod.equipment!) *
    (1 + 0.2 * skill(w, p, 'military', 'general'))
  const x = power(a, p, war.moraleA, war.supplyA),
    y = power(b, q, war.moraleB, war.supplyB) * defense
  if (x + y === 0) {
    war.end = '双方均无可用兵员'
    return
  }
  const ax = fixed(((a.army * 0.06 * y) / (x + y)) * (1.2 - 0.4 * war.supplyA) + war.carryA)
  const by = fixed(((b.army * 0.06 * x) / (x + y)) * (1.2 - 0.4 * war.supplyB) + war.carryB)
  const da = removeLives(a, Math.min(a.army, Math.floor(ax))),
    db = removeLives(b, Math.min(b.army, Math.floor(by)))
  a.warDeaths += da
  b.warDeaths += db
  w.warDead += da + db
  a.army -= da
  b.army -= db
  war.carryA = fixed(ax - da)
  war.carryB = fixed(by - db)
  war.lossA += da
  war.lossB += db
  const lead = Math.sign(x - y)
  war.moraleA = fixed(clip(war.moraleA + lead * 0.08 - (war.supplyA < 0.2 ? 0.15 : 0)))
  war.moraleB = fixed(clip(war.moraleB - lead * 0.08 - (war.supplyB < 0.2 ? 0.15 : 0)))
  war.stall = Math.abs(x - y) / (x + y) < 0.03 ? war.stall + 1 : 0
  const before = war.progress
  war.progress = fixed(clip(before + lead * Math.min(0.5, Math.abs(x - y) / (x + y) + 0.05), -1, 1))
  const event = socialEvent(w, p, 'battle', b.name + '交战，双方阵亡 ' + (da + db) + ' 人', {
    settlement: b.id,
    war: war.id,
    target: q.id,
    person: p.general || p.leader,
    before,
    after: war.progress,
    lossA: da,
    lossB: db,
    forceA: fixed(x),
    forceB: fixed(y),
    parents: [war.event],
  })
  participant(w, p.general || p.leader, event)
  participant(w, q.general || q.leader, event)
  if (war.progress >= 1 && !war.occupied) {
    war.occupied = true
    w.regions[b.region - 1]!.occupier = p.id
    socialEvent(w, p, 'occupation', b.name + '守军落败，实际控制权改变', {
      before: q.id,
      after: p.id,
      settlement: b.id,
      parents: [event],
      severity: 2,
    })
    war.end = '攻方完成占领'
  }
  const fatigue = (p: Polity, loss: number, n: number) =>
    clip(war.months / 60 + loss / Math.max(1, n * 0.05) + 0.2 * Number(p.defaultUntil > w.day))
  if (
    !war.end &&
    (war.moraleA < 0.2 ||
      war.moraleB < 0.2 ||
      war.progress <= -1 ||
      !a.army ||
      war.lossA >= 0.6 * war.initialA ||
      (war.lossB >= 0.6 * war.initialB && war.initialB) ||
      war.months >= 60 ||
      war.stall >= 12 ||
      fatigue(p, war.lossA, war.baseA) + fatigue(q, war.lossB, war.baseB) > 1)
  )
    war.end = '战损、士气或厌战程度超过阈值'
}
export function battle(w: World) {
  for (const c of w.cities) {
    c.warDeaths = 0
    c.militaryUse = {}
  }
  for (const id of w.activeWars as number[]) duel(w, w.wars[id - 1]!)
}
export function settleWars(w: World) {
  for (const id of w.activeWars as number[]) {
    const war = w.wars[id - 1]!
    if (war.end) finish(w, war, war.end, true)
  }
}
