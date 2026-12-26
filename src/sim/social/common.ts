import { alive, emit, fixed, rand32, type Row, type World, type Polity, type Settlement } from '../state'

export const systems: Record<string, string> = {
  band: '部落共议',
  bonded: '依附劳役制',
  crown: '王朝',
  charter: '君主立宪',
  parliament: '议会共和',
  republic: '总统共和',
  junta: '军政府',
  temple: '教团制',
  common: '公共所有制',
  councilAI: '算法议会',
}
export const roles: Record<string, string> = {
  leader: '首领',
  heir: '继承人',
  scholar: '学者',
  general: '将军',
  reformer: '改革者',
  retired: '卸任',
}
export function socialEvent(w: World, p: Polity, type: string, reason: string, data: Row = {}) {
  const c = w.cities[(data.settlement || p.capital) - 1]
  return emit(w, type, {
    polity: p.id,
    settlement: c?.id || 0,
    region: c?.region || 0,
    nameAtTime: p.name,
    place: c?.name || '',
    before: '',
    after: '',
    reason,
    severity: 1,
    ...data,
  })
}
export function byPolity(w: World) {
  const list: Settlement[][] = Array.from({ length: w.polities.length }, () => [])
  for (const c of w.cities) if (c.n > 0 && c.polity > 0) list[c.polity - 1]?.push(c)
  return list
}
export const towns = (w: World, p: Polity) => w.cities.filter((c) => c.polity === p.id && c.n > 0)
export function population(cities: Settlement[]) {
  let sum = 0
  for (const c of cities) sum += c.n
  return sum
}
export function mean(cities: Settlement[], key: string) {
  let sum = 0,
    n = 0
  for (const c of cities) {
    sum += c.n * (c[key] || 0)
    n += c.n
  }
  return n > 0 ? fixed(sum / n) : 0
}
export function countShares(cities: Settlement[], key: 'cultures' | 'faiths') {
  const out: Record<number, number> = {}
  for (const c of cities) for (const id in c[key]) out[+id] = (out[+id] || 0) + c[key][id]
  return out
}
export function major(shares: Record<number, number>) {
  let best = 0,
    n = 0
  for (const id in shares)
    if (shares[id]! > n) {
      best = +id
      n = shares[id]!
    }
  return best
}
export function skill(w: World, p: Polity, key: string, role = 'leader') {
  const person = w.people[p[role] - 1]
  return person && alive(person) && person.polity === p.id ? person[key] / 100 : 0
}
export function pair(w: World, a: number, b: number, create = true): Row | undefined {
  const l = Math.min(a, b),
    h = Math.max(a, b)
  let rel = w.relations.find((r) => r.a === l && r.b === h)
  if (!rel && create) {
    rel = {
      a: l,
      b: h,
      rho: 0,
      trade: false,
      alliance: false,
      embargo: false,
      war: false,
      harm: -3600,
      truce: 0,
      tradeUntil: 0,
      allianceUntil: 0,
      embargoUntil: 0,
      near: 0,
      lastContact: w.day,
      contact: 0,
    }
    w.relations.push(rel)
  }
  return rel
}
export function share(amount: number, part: number, total: number) {
  if (!amount || !part || !total) return 0
  // Largest remainder for two shares. Ties go to the older polity.
  const v = amount * part
  if (!Number.isSafeInteger(v * 2 + total))
    return Number((2n * BigInt(amount) * BigInt(part) + BigInt(total - 1)) / (2n * BigInt(total)))
  return Math.floor((2 * v + total - 1) / (2 * total))
}
export function rescale(shares: Record<number, number>, n: number) {
  const ids = Object.keys(shares).map(Number)
  const total = ids.reduce((s, id) => s + shares[id]!, 0)
  if (total === n || !total) return
  let left = n
  const weights = ids
    .map((id) => {
      const v = BigInt(n) * BigInt(shares[id]!)
      shares[id] = Number(v / BigInt(total))
      left -= shares[id]
      return { id, r: Number(v % BigInt(total)) }
    })
    .sort((a, b) => b.r - a.r || a.id - b.id)
  for (const { id } of weights) {
    if (left > 0) {
      shares[id] = shares[id]! + 1
      left--
    }
    if (!shares[id]) delete shares[id]
  }
}
// Named people and armed forces are members of the population.
export function removeLives(c: Settlement, number: number) {
  const amount = Math.min(c.n, number)
  if (!amount) return 0
  const byGroup = Object.fromEntries(c.groups.map((g) => [g.id, g.n]))
  c.n -= amount
  rescale(byGroup, c.n)
  for (const g of c.groups) g.n = byGroup[g.id] || 0
  rescale(c.cultures, c.n)
  rescale(c.faiths, c.n)
  return amount
}
const families =
  '顾黎林郁闻陶凌云丘程姜祁卫南景叶许钟纪时容裴连田舒常兰洪孟季桑连陆方任吴齐柳章苏萧公邵严江许莫唐郑安任'
const roots = '青舟川遥玄知长北星昭松照怀衡良玄霁苇泉桂南泽雁白远寒湘石疏蔚海凌屿春澄延望如正明乐允'
const ends = '初安原光桥临行原舒年山澜和仪云舟安竹游之鱼宁黎天禾城林辰清平远归水音松泽溪秋平阳'
export function named(w: World, id: number) {
  const key = rand32(w.seed, w.day, 'politics', id, 'name')
  return (
    families.charAt(key % families.length) +
    roots.charAt((key >>> 8) % roots.length) +
    ends.charAt((key >>> 16) % ends.length)
  )
}
export function placeBase(name: string) {
  return name.replace(/(营地|部落|村庄|首府|公国|邦联|自治领|王国|共和邦|港|城|村|镇|国|邦)$/, '') || name
}
export function unique(w: World, name: string) {
  let candidate = name,
    i = 1
  while (w.polities.some((p) => p.name === candidate)) candidate = name + '·' + ++i
  return candidate
}
export function existing(w: World, id: number) {
  const p = w.polities[id - 1]
  if (!p || p.id !== id || !alive(p)) throw new Error('政治实体已消亡或不存在')
  return p
}
