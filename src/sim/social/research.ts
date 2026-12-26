import tree from '../../../spec/tech.json'
import economy from '../../../spec/economy.json'
import {
  alive,
  clip,
  fixed,
  rand32,
  type World,
  type Polity,
  type Settlement,
  type Row,
  type Amounts,
} from '../state'
import { byPolity, mean, population, socialEvent, skill } from './common'

type Tech = (typeof tree.nodes)[number]
const nodes = new Map(tree.nodes.map((n) => [n.id, n]))
const factor = new Set(['laborEfficiency', 'farmYield', 'gatherYield', 'spoilage', 'freight'])
const limit = new Set(['health', 'education', 'automation'])
export function modifiers(tech: string[]): Amounts {
  const m: Amounts = {
    ...economy.mods,
    reach: 0,
    research: 0,
    equipment: 0,
    defense: 0,
    administration: 0,
    trust: 0,
    cohesion: 0,
    droughtBuffer: 0,
    emissions: 0,
    credit: 0,
  }
  const known = new Set(tech)
  for (const t of tree.nodes) if (known.has(t.id)) m[t.modifier] = fixed((m[t.modifier] || 0) + t.add)
  for (const k of factor) m[k] = Math.max(0.2, m[k]!)
  for (const k of limit) m[k] = clip(m[k]!, 0, k === 'automation' ? 0.99 : 1)
  return m
}
export function needed(p: Polity, id: string): string[] {
  const result = new Set<string>()
  function visit(id: string) {
    const tech = nodes.get(id)
    if (!tech) throw new Error('未知技术编号')
    if (p.tech.includes(id) || result.has(id)) return
    tech.requires.forEach(visit)
    result.add(id)
  }
  visit(id)
  return tree.nodes.filter((t) => result.has(t.id)).map((t) => t.id)
}
function refresh(p: Polity) {
  const known = new Set(p.tech)
  p.stage = 0
  p.available = []
  for (const t of tree.nodes) {
    if (known.has(t.id)) p.stage = Math.max(p.stage, t.stage)
    else if (t.requires.every((id) => known.has(id))) p.available.push(t.id)
  }
  p.mod = modifiers(p.tech)
}
export function setupResearch(w: World, p: Polity, stage: number, river = false) {
  p.tech = river ? ['tools0', 'caches'] : tree.nodes.filter((n) => n.stage <= stage).map((n) => n.id)
  p.origins = {}
  p.points = 0
  p.progress = {}
  p.studyMonths = []
  p.spread = {}
  p.project = { orbit: 0, voyages: 0, voyage: 0, supply: 0, blockage: '尚未掌握载人航天' }
  for (const id of p.tech) {
    p.origins[id] = { day: w.day, via: '创世' }
    w.inventions[id] ??= { polity: p.id, day: w.day, initial: true }
  }
  refresh(p)
  if (river) {
    p.research = 'agriculture'
    p.progress.agriculture = fixed(
      (p.id === 1 ? 0.95 : 0.3 + 0.1 * (p.id - 2)) * nodes.get('agriculture')!.cost,
    )
    p.focus = true
  } else p.research = p.available[0] || ''
}
export function grant(w: World, p: Polity, id: string, ancestors = false, via = '干预') {
  const list = needed(p, id)
  if (!ancestors && list.length > 1)
    throw new Error(
      '缺少前置技术 · ' +
        list
          .slice(0, -1)
          .map((t) => nodes.get(t)!.name)
          .join('、'),
    )
  if (!list.length) return list
  for (const node of list) {
    const t = nodes.get(node)!
    const first = !w.inventions[node]
    const origin = p.spread[node]
    const event = socialEvent(w, p, 'tech', via + ' · ' + t.name + '，' + (first ? '世界首创' : '完成研制'), {
      before: p.progress[node] || 0,
      after: t.cost,
      tech: t.id,
      first,
      via,
      person: p.scholar || p.leader,
      parents: origin ? [origin.event] : [],
      severity: first ? 3 : 2,
    })
    p.tech.push(node)
    p.origins[node] = { day: w.day, via, event }
    p.progress[node] = t.cost
    if (first) w.inventions[node] = { day: w.day, polity: p.id, event }
    if (p.research === node) {
      p.focus = false
      p.research = ''
    }
  }
  refresh(p)
  p.research ||= p.available[0] || ''
  if (list.some((id) => nodes.get(id)!.modifier === 'reach' || id === 'roads')) w.routeDirty = true
  return list
}
export function researchMonth(w: World, p: Polity, cities: Settlement[]) {
  let spent = 0,
    food = 0,
    n = 0,
    power = 0,
    education = 0
  for (const c of cities) {
    spent += c.educationPaid || 0
    food += c.coverage * c.n
    n += c.n
    power += c.powerOutput || 0
    education += c.n * (c.literacy || 0)
  }
  const history: [number, number, number][] = p.studyMonths
  history.push([spent, n, food])
  if (history.length > 12) history.shift()
  p.powerMonths = power ? (p.powerMonths || 0) + 1 : 0
  p.unpowered = power ? 0 : (p.unpowered || 0) + 1
  p.edIndex = clip(
    fixed(history.reduce((s, m) => s + m[0], 0) / Math.max(1, 80 * history.reduce((s, m) => s + m[1], 0))),
  )
  if (!n || !p.research || !w.rules.researchRate) {
    p.researchRate = 0
    return
  }
  const rate =
    (w.rules.researchRate *
      (1 + p.mod.research!) *
      (0.9 +
        (0.35 * food) / n +
        (0.8 * education) / n +
        0.6 * p.edIndex +
        0.2 * skill(w, p, 'intellect', 'scholar'))) /
    12
  p.researchRate = fixed(rate)
  p.progress[p.research] = fixed((p.progress[p.research] || 0) + p.researchRate)
}
// Scores only depend on current needs, prerequisite-complete fronts and the
// previous quarter's neighbours. Dissemination never reads a later turn.
function shortlist(
  w: World,
  p: Polity,
  cities: Settlement[],
  neighbors: { id: number; tech: Set<string>; contact: number }[],
) {
  const food = mean(cities, 'coverage')
  const hunger = clip(
    1 -
      food +
      Math.max(
        0,
        1 - cities.reduce((s, c) => s + (c.stock.food || 0), 0) / Math.max(1, population(cities) * 2000),
      ),
  )
  const missingMineral = cities.some((c) => !w.regions[c.region - 1]?.resources?.ironOre)
  const illiterate = 1 - mean(cities, 'literacy')
  const priority: Amounts = {
    tools0: 0.76,
    caches: 0.86,
    agriculture: 1,
    irrigation: 0.45 + 0.55 * hunger,
    fishing: 0.28 + 0.65 * hunger,
    granary: 0.4 + 0.6 * hunger,
    nets: 0.25 + 0.7 * hunger,
    ore: missingMineral ? 0.7 : 0.2,
    metallurgy: missingMineral ? 0.71 : 0.36,
    market: missingMineral ? 0.72 : 0.36,
    calendar: 0.57,
    writing: 0.4 + 0.55 * illiterate,
    schools: 0.3 + 0.65 * illiterate,
    academy: 0.25 + 0.6 * illiterate,
    masonry: p.war ? 0.95 : 0.3,
    electricity: 0.72,
    spaceflight: 0.61,
  }
  const options: { id: string; score: number; source: number; contact: number }[] = []
  for (const id of p.available as string[]) {
    const t = nodes.get(id)!
    let contacts = 0,
      source = 0,
      contact = 0
    for (const other of neighbors)
      if (other.tech.has(id)) {
        contacts++
        if (other.contact > contact) {
          source = other.id
          contact = other.contact
        }
      }
    const interest = rand32(w.seed, 0, 'research', p.id, 'interest:' + id) / 4294967296
    const need = priority[id] ?? (p.war && t.modifier === 'equipment' ? 1 : 0.32)
    const score = fixed(
      0.5 * need +
        (0.2 * contacts) / Math.max(1, neighbors.length) +
        0.2 * clip((p.progress[id] || 0) / t.cost) +
        0.1 * interest,
    )
    options.push({ id, score, source, contact })
  }
  options.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return options
}
export function researchQuarter(w: World, cities = byPolity(w)) {
  const known = w.polities.map((p) => new Set(p.tech))
  const partners: { id: number; tech: Set<string>; contact: number }[][] = w.polities.map(() => [])
  for (const r of w.relations)
    if (r.contact > 0 && !r.war) {
      if (!known[r.a - 1] || !known[r.b - 1]) continue
      partners[r.a - 1]!.push({ id: r.b, tech: known[r.b - 1]!, contact: r.contact })
      partners[r.b - 1]!.push({ id: r.a, tech: known[r.a - 1]!, contact: r.contact })
    }
  for (const p of w.polities)
    if (alive(p) && p.available.length) {
      const loc = cities[p.id - 1]!
      const near = partners[p.id - 1]!
      if (!loc.length) continue
      let choices = shortlist(w, p, loc, near)
      const transfer = choices.find((x) => x.source && (p.progress[x.id] || 0) < 0.9 * nodes.get(x.id)!.cost)
      if (transfer && w.rules.diffusion > 0) {
        const t = nodes.get(transfer.id)!
        const before = p.progress[t.id] || 0
        const contact = clip(transfer.contact * (0.5 + 0.5 * mean(loc, 'literacy')), 0, 2)
        const after = fixed(
          Math.min(t.cost * 0.9, before + t.cost * Math.min(0.02, 0.001 * w.rules.diffusion * contact)),
        )
        p.progress[t.id] = after
        if (!p.spread[t.id] && after > before) {
          const other = w.polities[transfer.source - 1]!
          const event = socialEvent(w, p, 'spread', other.name + '传入' + t.name, {
            tech: t.id,
            source: other.id,
            before,
            after,
          })
          p.spread[t.id] = { day: w.day, source: other.id, event }
        }
      }
      for (let i = 0; i < 2 && choices.length; i++) {
        const current = choices.find((x) => x.id === p.research)
        const first = choices[0]!
        const complete = choices.find((x) => (p.progress[x.id] || 0) >= nodes.get(x.id)!.cost)
        const selected =
          complete || (current && (p.focus || current.score + 0.2 >= first.score) ? current : first)
        p.research = selected.id
        p.directions = choices
        const t = nodes.get(selected.id)!
        const amount = fixed((p.progress[selected.id] || 0) + p.points)
        p.points = 0
        p.progress[selected.id] = amount
        if (amount < t.cost) break
        p.points = fixed(amount - t.cost)
        p.progress[selected.id] = t.cost
        grant(w, p, t.id, false, '自主研究')
        choices = shortlist(w, p, loc, near)
        p.directions = choices
        p.research = choices[0]?.id || ''
      }
    }
}

// Called while electricity is still usable, before the economy's loss pass.
export function advanceSpace(w: World, p: Polity, cities: Settlement[]) {
  if (!p.tech.includes('spaceflight')) return
  const project = p.project
  const deep = project.orbit >= 12
  if (deep && !p.tech.includes('deepSpace')) {
    project.blockage = '缺少深空远航技术'
    return
  }
  if (deep && (!w.rules.researchRate || !cities.some((c) => c.educationPaid > 0))) {
    project.blockage = '研究经费中断'
    project.supply = 0
    return
  }
  const order: [string, number][] = deep
    ? [
        ['orbital', 5000],
        ['food', 10000],
        ['power', 5000],
      ]
    : [['orbital', 1000]]
  const free = (c: Settlement, id: string) =>
    Math.max(0, (c.stock[id] || 0) - (id === 'food' ? c.n * 1000 : 0))
  for (const [id, qty] of order) {
    const available = cities.reduce((s, c) => s + free(c, id), 0)
    if (available < qty) {
      project.blockage =
        '缺' + economy.goods.find((g) => g.id === id)!.name + ' ' + fixed((qty - available) / 1000)
      if (id === 'power') project.supply = 0
      return
    }
  }
  for (const [id, qty] of order) {
    let due = qty
    for (const c of cities) {
      const used = Math.min(due, free(c, id))
      if (used > 0) c.stock[id] = c.stock[id]! - used
      due -= used
      if (!due) break
    }
  }
  project.blockage = ''
  if (!deep) {
    if (++project.orbit === 12)
      socialEvent(w, p, 'orbit', '12 个月交付 12 套轨道组件，完成首次入轨', {
        before: 11,
        after: 12,
        severity: 3,
      })
  } else {
    project.supply++
    project.voyage++
    if (project.voyage >= 24 && project.supply >= 24) {
      socialEvent(w, p, 'voyage', '连续供电与研究，已交付 ' + project.voyage * 5 + ' 套组件', {
        before: project.voyages,
        after: project.voyages + 1,
        severity: 3,
      })
      project.voyage = 0
      project.supply = 0
      project.voyages++
    }
  }
}
