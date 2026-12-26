import {
  check,
  integer,
  range,
  keys,
  worldKeys,
  policyKeys,
  validateField,
  economy,
  tech,
  cmp,
  type Cursor,
} from './config'
import { emit, alive, nextId, locked, type World, type Row, type Settlement, type Polity } from './state'
import { initCity, people, cashTotal, refreshRoutes, transferPeople } from './economy'
import { editTerrain, disaster, updateWeather } from './geo'
import { socialCommand, cleanup, foundPolity, lifespanChanged } from './society'
import { match } from './metrics'

export const ops: Record<string, string> = {
  world: 'set',
  policy: 'polity set days lock',
  regime: 'polity system grantPrerequisites',
  finance: 'polity deltaMills',
  redistribute: 'polity strength',
  stock: 'settlement good qty',
  grant: 'polity techId includeAncestors',
  pact: 'a b kind',
  port: 'settlement open days',
  weather: 'regionIds rainFactor tempDelta days',
  disaster: 'regionIds kind strength days',
  terrain: 'runs tool value relocation good',
  seaLevel: 'value relocation',
  people: 'settlement delta culture faith cargo',
  found: 'targetTile n source name',
  split: 'polity regions',
  merge: 'polity into',
  dissolve: 'polity disposition into',
  person: 'personId set',
  'effect.end': 'effectId',
  'rule.add': 'rule',
  'rule.toggle': 'ruleId enabled',
  'rule.remove': 'ruleId',
  mark: 'name text',
}
const goods = new Set(economy.goods.map((g) => g.id))
export function safe(x: any, d = 0) {
  check(d <= 32, '文件嵌套过深')
  if (typeof x === 'string')
    check(
      !/(?:https?|javascript|data|file):|<\/?[a-z]|[\u0000-\u0008]/i.test(x),
      '含有不支持的外部地址或标记',
    )
  if (typeof x === 'number') check(Number.isFinite(x), '数值无效')
  if (x && typeof x === 'object' && !ArrayBuffer.isView(x))
    for (const k of Object.keys(x)) {
      check(!['__proto__', 'constructor', 'prototype'].includes(k), '危险键')
      safe(x[k], d + 1)
    }
}
function fields(c: Row) {
  check(c && typeof c.op === 'string' && Object.hasOwn(ops, c.op), '未知指令')
  keys(c, ['op', ...ops[c.op]!.split(' ')])
  if ('days' in c) integer(c.days, 1, 3600000)
  if (ops[c.op]!.split(' ').includes('set')) check(c.set && Object.keys(c.set).length, '请选择字段')
  if ('relocation' in c)
    check(c.relocation === 'reject' || c.relocation === 'move', '请选择有效的居民安置方式')
}
function targets(c: Row): string[] {
  const [op, id] = [c.op, c.polity ?? c.settlement ?? c.personId ?? c.ruleId ?? c.effectId ?? '']
  if (op === 'weather')
    return [...new Set<number>(c.regionIds)].flatMap((r) =>
      ['rainFactor', 'tempDelta'].filter((k) => k in c).map((k) => op + r + '.' + k),
    )
  if (op === 'pact') return [op + [c.a, c.b].sort().join('-')]
  if (op === 'rule.toggle' || op === 'rule.remove') return ['rule.' + id]
  if (op === 'mark' || op === 'rule.add') return []
  return (c.set ? Object.keys(c.set) : [c.good ?? c.techId ?? c.targetTile ?? '']).map(
    (k) => op + id + '.' + k,
  )
}
const spending = ['educationShare', 'militaryShare', 'welfareShare', 'infrastructureShare']
function policyShape(c: Row) {
  keys(c.set, policyKeys)
  if ('lock' in c) check(typeof c.lock === 'boolean')
  for (const k in c.set) {
    const v = c.set[k]
    if (k === 'ownership') check(['private', 'shared', 'public'].includes(v))
    else if (k === 'stance') check(['peace', 'balanced', 'expansion'].includes(v))
    else if (k === 'tradeOpen') check(typeof v === 'boolean')
    else range(v)
  }
  check(spending.reduce((n, k) => n + (c.set[k] ?? 0), 0) <= 1 + 1e-10, '四项预算合计超过 100%')
}
// Validate the complete batch at every known expiry. Two fields of a
// single temporary budget revert together, even if they share a date.
function checkSpending(w: World, p: Polity) {
  const relevant = w.effects.filter(
    (e) => e.op === 'policy' && e.polity === p.id && spending.some((k) => k in e.set),
  )
  const horizons = new Set<number>([w.day - 1])
  const original = { ...p.policy }
  for (const e of relevant.slice().reverse()) {
    Object.assign(original, e.old)
    if (e.until != null) horizons.add(e.until)
  }
  for (const day of horizons) {
    const next = { ...original }
    for (const e of relevant) if (e.until == null || e.until > day) Object.assign(next, e.set)
    check(
      spending.reduce((n, k) => n + next[k], 0) <= 1 + 1e-10,
      day < w.day ? '四项预算合计超过 100%' : '第 ' + (day + 1) + ' 日恢复原政策时预算将超过 100%',
    )
  }
}
function weatherShape(c: Row) {
  integer(c.days, 1, 3600000)
  check(
    Array.isArray(c.regionIds) &&
      c.regionIds.length > 0 &&
      c.regionIds.every((n: number) => Number.isSafeInteger(n) && n > 0),
    '请选择有效陆区',
  )
  check(c.rainFactor != null || c.tempDelta != null, '请选择降水或气温变动')
  if ('rainFactor' in c) range(c.rainFactor, 0, 4)
  if ('tempDelta' in c) range(c.tempDelta, -20, 20)
}
function markText(c: Row) {
  const text = c.name ?? c.text
  check(typeof text === 'string' && text.trim().length && text.length <= 100, '标记须为 1–100 字')
  return text
}
function effect(w: World, c: Row, old: Row, auto: boolean) {
  w.effects.push({
    ...c,
    old,
    id: nextId(w, 'effect'),
    from: w.day + 1,
    until: c.days ? w.day + c.days : null,
    auto,
  })
}
export function end(w: World, id: number) {
  const i = w.effects.findIndex((e) => e.id === id)
  check(i >= 0, '效果已结束')
  const [e] = w.effects.splice(i, 1) as [Row]
  for (const k of Object.keys(e.old)) {
    const newer = w.effects
      .slice(i)
      .find((a) => a.op === e.op && a.polity === e.polity && a.settlement === e.settlement && k in a.old)
    if (newer) newer.old[k] = e.old[k]
    else if (e.op === 'policy') w.polities[e.polity - 1]!.policy[k] = e.old[k]
    else if (e.op === 'port') {
      w.cities[e.settlement - 1]!.open = e.old.open
      refreshRoutes(w)
    }
  }
  if (e.op === 'weather') updateWeather(w)
  emit(w, 'expired', { effectId: id, reason: e.op, settlement: e.settlement, polity: e.polity })
}
export function ruleShape(r: Row) {
  safe(r)
  keys(r, ['when', 'do', 'cooldown', 'limit'])
  integer(r.cooldown, 1, 3600000)
  integer(r.limit, 1, 10000)
  const a = r.when
  check(a && typeof a === 'object' && !Array.isArray(a), '缺少有效规则条件')
  if (a.kind === 'every') {
    keys(a, ['kind', 'days', 'anchor'])
    integer(a.days, 1, 3600000)
    integer(a.anchor)
  } else if (a.kind === 'cross') {
    keys(a, ['kind', 'metric', 'scope', 'direction', 'value'])
    check(
      ['up', 'down'].includes(a.direction) &&
        Number.isFinite(a.value) &&
        'food treasury pop states shortage blocked happiness unemployment gdp trade'
          .split(' ')
          .includes(a.metric),
      '无效指标',
    )
    if (a.scope !== undefined && a.scope !== 'world') {
      keys(a.scope, ['id', 'settlement', 'polity'])
      check(Object.keys(a.scope).length === 1, '请提供一个监测对象')
      for (const v of Object.values(a.scope)) integer(v as number, 1)
    }
    if (['food', 'treasury', 'shortage', 'blocked'].includes(a.metric))
      check(
        a.scope?.id ||
          (a.metric === 'treasury' ? a.scope?.polity : a.metric !== 'blocked' && a.scope?.settlement),
        '缺少监测对象编号',
      )
  } else {
    keys(a, ['kind', 'type', 'filter'])
    check(
      a.kind === 'event' && typeof a.type === 'string' && /^[a-z][a-zA-Z.]{0,39}$/.test(a.type),
      '无效事件',
    )
    if (a.filter !== undefined) {
      keys(a.filter, ['polity', 'settlement', 'person', 'tech', 'severity'])
      for (const k in a.filter) {
        if (k === 'tech')
          check(
            tech.nodes.some((n) => n.id === a.filter.tech),
            '未知科技',
          )
        else integer(a.filter[k], k === 'severity' ? 0 : 1)
      }
    }
  }
  check(Array.isArray(r.do) && r.do.length > 0 && r.do.length <= 8, '每条规则允许 1–8 个动作')
  for (const c of r.do) {
    check(c && ['finance', 'stock', 'policy', 'weather', 'port', 'mark'].includes(c.op), '不支持该自动动作')
    if (c.op === 'finance' && 'factor' in c) {
      keys(c, ['op', 'polity', 'factor'])
      range(c.factor, 0, 10)
    } else fields(c)
    for (const k of ['polity', 'settlement'])
      if (ops[c.op]!.split(' ').includes(k)) {
        if (k === 'polity' && c[k] === '$richest') continue
        if (
          a.kind === 'event' &&
          (['$event', '$subject'].includes(c[k]) || (k === 'settlement' && c[k] === '$settlement'))
        )
          continue
        integer(c[k], 1)
      }
    switch (c.op) {
      case 'finance':
        if (!('factor' in c)) integer(c.deltaMills, -Number.MAX_SAFE_INTEGER)
        break
      case 'stock':
        check(goods.has(c.good), '未知商品')
        integer(c.qty, -Number.MAX_SAFE_INTEGER)
        break
      case 'weather':
        weatherShape(c)
        break
      case 'policy':
        policyShape(c)
        break
      case 'port':
        check(typeof c.open === 'boolean', '请指定开放或关闭')
        break
      case 'mark':
        markText(c)
        break
    }
  }
}
function execute(w: World, c: Row, auto: boolean) {
  fields(c)
  const p = w.polities[c.polity - 1]!,
    s = w.cities[c.settlement - 1]!,
    op = c.op
  const old: Row = {}
  if (ops[op]!.split(' ').includes('polity'))
    check(p && p.id === c.polity && alive(p), '目标政体不存在或已消亡')
  if (ops[op]!.split(' ').includes('settlement'))
    check(s && s.id === c.settlement && s.n, '目标聚落不存在或已荒废')
  const event: Row = {
    op,
    polity: c.polity ?? s?.polity,
    settlement: c.settlement,
    person: c.personId,
    auto,
    after: c.set ?? c,
  }
  switch (op) {
    case 'world':
      keys(c.set, worldKeys)
      for (const k in c.set) {
        validateField(k, c.set[k])
        old[k] = w.rules[k]
        w.rules[k] = c.set[k]
      }
      if ('meanTemp' in c.set) updateWeather(w)
      if (c.set.warAllowed === false) {
        socialCommand(w, { op: 'peaceAll' })
        refreshRoutes(w)
      }
      break
    case 'policy': {
      policyShape(c)
      for (const k in c.set) {
        const v = c.set[k]
        if (locked(w, p.id, k)) check(!auto && (c.days || c.lock), '政策仍在锁定期，请先解除')
        old[k] = p.policy[k]
        p.policy[k] = v
      }
      if ('tradeOpen' in c.set) refreshRoutes(w)
      if (c.days || c.lock) effect(w, c, old, auto)
      break
    }
    case 'finance': {
      const n = integer(c.deltaMills, -Number.MAX_SAFE_INTEGER)
      check(p.treasury + n >= 0, 'INSUFFICIENT_FUNDS')
      old.treasury = p.treasury
      p.treasury = integer(p.treasury + n)
      w.external += n
      event.deltaMills = n
      event.after = p.treasury
      break
    }
    case 'redistribute': {
      const a = w.cities
        .filter((v) => v.polity === p.id)
        .flatMap((v) => v.groups)
        .filter((g) => g.n)
      const total = a.reduce((n, g) => n + g.cash, 0),
        N = a.reduce((n, g) => n + g.n, 0)
      check(N > 0)
      const f = BigInt(Math.round(range(c.strength) * 1e6)),
        div = 1000000n * BigInt(N)
      const shares = a.map((g) => {
        const num = BigInt(total) * BigInt(g.n) * f + (1000000n - f) * BigInt(g.cash) * BigInt(N)
        g.cash = Number(num / div)
        return { g, rem: Number(num % div) }
      })
      shares
        .sort((a, b) => b.rem - a.rem || a.g.id - b.g.id)
        .slice(0, total - a.reduce((n, g) => n + g.cash, 0))
        .forEach(({ g }) => g.cash++)
      break
    }
    case 'stock':
      check(goods.has(c.good), '未知商品')
      old[c.good] = s.stock[c.good] ?? 0
      s.stock[c.good] = integer(old[c.good] + integer(c.qty, -Number.MAX_SAFE_INTEGER))
      event.after = s.stock[c.good]
      break
    case 'port':
      check(s.port, 'NO_PORT')
      check(typeof c.open === 'boolean')
      old.open = s.open
      s.open = c.open
      effect(w, c, old, auto)
      refreshRoutes(w)
      break
    case 'weather':
    case 'disaster': {
      check(
        Array.isArray(c.regionIds) &&
          c.regionIds.length &&
          c.regionIds.every((id: number) => w.regions[id - 1]?.id === id),
        '请选择有效陆区',
      )
      c.regionIds = [...new Set<number>(c.regionIds)].sort((a, b) => a - b)
      if (op === 'weather') {
        weatherShape(c)
        effect(w, c, {}, auto)
        updateWeather(w)
      } else {
        check(['drought', 'fire', 'flood'].includes(c.kind))
        range(c.strength)
        if (c.kind === 'drought') integer(c.days, 1, 3600000)
        disaster(w, c)
      }
      break
    }
    case 'terrain':
    case 'seaLevel': {
      if (op === 'terrain') {
        check(Array.isArray(c.runs) && c.runs.length > 0, '先在地图上刷选地块')
        let last = -1
        for (const [i, len] of c.runs) {
          const width = w.map.width
          integer(i, last + 1, width * w.map.height - 1)
          integer(len, 1, width - (i % width))
          last = i + len - 1
        }
        check('lift lower land sea river forest fertility ore'.split(' ').includes(c.tool), '无效工具')
      }
      check(Number.isFinite(c.value), '请输入有效的地形参数')
      event.after = editTerrain(w, c)
      refreshRoutes(w, true)
      break
    }
    case 'people': {
      const before = cashTotal(w)
      old.n = s.n
      integer(c.delta, -s.n, 1e10)
      if ('culture' in c)
        check(
          w.cultures.some((i) => i.id === c.culture),
          '未知文化编号',
        )
      if ('faith' in c) check(c.faith === 0 || w.faiths.some((i) => i.id === c.faith), '未知信仰编号')
      if ('cargo' in c) keys(c.cargo, [...goods, 'cash', 'cashMills', 'mills'])
      const h = w.highWater
      people(w, s, c.delta, c)
      w.highWater = h + Math.max(0, c.delta)
      w.external += cashTotal(w) - before
      event.after = s.n
      break
    }
    case 'found': {
      if ('source' in c) integer(c.source, 1)
      const tile = integer(c.targetTile, 0, w.map.width * w.map.height - 1),
        r = w.regions[w.map.region[tile] - 1]
      check(r && !r.polity && !w.cities.some((s) => s.tile === tile && s.n), '请选择无主陆地')
      integer(c.n, 50, Math.floor(r.area * 180 * (0.2 + 0.8 * r.T) * (0.4 + 0.6 * r.W) * (0.6 + 0.4 * r.F)))
      check(typeof c.name === 'string' && c.name.trim() && c.name.length <= 30, '请输入 1–30 字名称')
      const before = cashTotal(w),
        city = {
          id: nextId(w, 'city'),
          tile,
          name: c.name,
          region: r.id,
          n: c.source ? 0 : c.n,
          kind: 'camp',
          port: false,
          open: true,
          hinterland: [r.id],
          polity: w.polities.length + 1,
        } as unknown as Settlement
      w.cities.push(city)
      foundPolity(w, city)
      r.polity = city.polity
      initCity(w, city)
      if (c.source) {
        const src = w.cities[integer(c.source, 1) - 1]
        check(src && src.n >= c.n + 50)
        transferPeople(w, src, city, c.n, true)
        check(city.n === c.n, '母体资源或人口不足')
      } else w.highWater += c.n
      w.external += cashTotal(w) - before
      event.settlement = city.id
      refreshRoutes(w, true)
      break
    }
    case 'person': {
      const a = w.people[integer(c.personId, 1) - 1]
      check(a && alive(a), '人物已故或不存在')
      keys(c.set, [
        'intellect',
        'military',
        'administration',
        'diplomacy',
        'ambition',
        'integrity',
        'lifespan',
      ])
      for (const k in c.set) {
        old[k] = a[k]
        a[k] =
          k === 'lifespan'
            ? integer(c.set[k], Math.max(30, Math.floor((w.day - a.birth) / 360) + 1), 150)
            : integer(c.set[k], 0, 100)
      }
      if (c.set.lifespan) lifespanChanged(w, a)
      break
    }
    case 'regime':
    case 'pact':
    case 'split':
    case 'merge':
    case 'dissolve':
    case 'grant':
      if (op === 'grant')
        check(
          tech.nodes.some((n) => n.id === c.techId),
          '未知科技',
        )
      if (op === 'dissolve' && typeof c.disposition === 'string')
        check(['autonomy', 'transfer', 'merge'].includes(c.disposition), '无效解散方式')
      socialCommand(w, c)
      refreshRoutes(w)
      break
    case 'effect.end':
      end(w, integer(c.effectId, 1))
      break
    case 'rule.add': {
      check(w.auto.length < 64, '规则数量已达 64')
      ruleShape(c.rule)
      const rule = { ...structuredClone(c.rule), id: nextId(w, 'rule'), enabled: true, count: 0, last: null }
      if (rule.when.kind === 'cross') match(w, rule.when, [], true)
      w.auto.push(rule)
      break
    }
    case 'rule.remove':
    case 'rule.toggle': {
      const rule = w.auto.find((r) => r.id === c.ruleId)
      check(rule, '规则不存在')
      if (op === 'rule.toggle') {
        check(typeof c.enabled === 'boolean')
        rule.enabled = c.enabled
      } else w.auto.splice(w.auto.indexOf(rule), 1)
      break
    }
    case 'mark':
      event.reason = markText(c)
      break
    default:
      throw Error('未知命令')
  }
  event.before = old
  emit(w, op === 'mark' ? 'mark' : auto ? 'automatic' : 'command', event)
}
export function applyCommand(w: World, changes: Row[], at: Cursor = w, auto = false): World {
  check(!cmp(w, at) && w.seq === at.seq && w.day === at.day, 'STALE_CURSOR')
  check(Array.isArray(changes) && changes.length >= 1 && changes.length <= 64, '每批 1–64 个操作')
  safe(changes)
  const tx = structuredClone(w),
    used = new Set<string>()
  if (!auto) tx.seq++
  for (const change of structuredClone(changes)) {
    fields(change)
    for (const k of targets(change)) {
      check(!used.has(k), '同一批次存在冲突')
      used.add(k)
    }
    execute(tx, change, auto)
  }
  if (changes.some((c) => c.op === 'policy' || c.op === 'effect.end'))
    for (const p of tx.polities) if (alive(p)) checkSpending(tx, p)
  cleanup(tx)
  tx.extinct = !tx.cities.some((s) => s.n)
  check(cashTotal(tx) - cashTotal(w) === tx.external - w.external, '现金核账失败')
  return tx
}
export function runRules(w: World, events: Row[]) {
  const todo: Row[] = [],
    used = new Set<string>()
  let remaining = 128
  for (const r of w.auto.slice().sort((a, b) => a.id - b.id)) {
    if (!r.enabled || r.count >= r.limit || (r.last != null && w.day - r.last < r.cooldown)) continue
    const sources =
      r.when.kind === 'event'
        ? [...new Map(events.filter((e) => match(w, r.when, [e])).map((e) => [e.id, e])).values()].sort(
            (a, b) => a.id - b.id,
          )
        : match(w, r.when, events)
          ? [{}]
          : []
    for (const e of sources.slice(0, r.limit - r.count)) {
      const actions = r.do.map((a: Row) => {
        const c = { ...a }
        if (c.polity === '$richest')
          c.polity = w.polities.filter(alive).sort((a, b) => b.treasury - a.treasury || a.id - b.id)[0]?.id
        for (const k of ['polity', 'settlement']) if (typeof c[k] === 'string') c[k] = e[k]
        if (c.factor != null) {
          const t = w.polities[c.polity - 1]?.treasury || 0
          c.deltaMills = Number((BigInt(t) * BigInt(Math.round(c.factor * 1e6))) / 1000000n) - t
          delete c.factor
        }
        return c
      })
      todo.push({ id: r.id, actions, source: e.id })
    }
  }
  for (const { id, actions, source } of todo) {
    try {
      const writes = actions.flatMap(targets)
      check(actions.length <= remaining, '超出当日配额')
      check(
        !writes.some((k: string) => used.has(k) || w.effects.some((e) => !e.auto && targets(e).includes(k))),
        '与已有操作或玩家锁冲突',
      )
      const tx = applyCommand(w, actions, w, true),
        r = tx.auto.find((r) => r.id === id)!
      r.count++
      r.last = w.day
      r.source = source
      r.error = ''
      Object.assign(w, tx)
      remaining -= actions.length
      writes.forEach((k: string) => used.add(k))
    } catch (err) {
      const r = w.auto.find((r) => r.id === id)!
      r.error = String(err)
      r.last = w.day
      emit(w, 'skipped', { reason: r.error, ruleId: id })
    }
  }
}
