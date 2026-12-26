import { clip, emit, fixed, type World, type Settlement, type Group, type Polity, type Row } from '../state'
import { base, consumption, getAccount, known, losses, needs, owner } from './base'
import { divide, mean, money, mul, quote, roll, spoil, times } from './math'
import { advanceSpace } from '../social/research'

type Bond = { city: number; group: number; amount: number; due: number; late: number }
export function splitBonds(p: Polity, q: Polity, numerator: number, denominator: number) {
  p.bonds ??= []
  q.bonds ??= []
  const transfer = divide(p.debt, [denominator - numerator, numerator])[1] || 0
  const shares = divide(
    transfer,
    p.bonds.map((b: Bond) => b.amount),
  )
  for (let i = 0; i < p.bonds.length; i++) {
    const b = p.bonds[i],
      amount = shares[i]!
    if (amount) {
      q.bonds.push({ ...b, amount })
      b.amount -= amount
    }
  }
  p.bonds = p.bonds.filter((b: Bond) => b.amount > 0)
  q.debt = (q.debt || 0) + transfer
  p.debt -= transfer
}
function debtService(w: World, p: Polity, loc: Settlement[], opening: number) {
  p.bonds ??= []
  p.taxHistory ??= []
  p.debtService = 0
  p.issuedDebt = 0
  if (p.bonds.length) {
    const bonds: Bond[] = p.bonds
    const interest = bonds.map((b) => times(b.amount, 0.0025, true))
    const sumInterest = interest.reduce((a, b) => a + b, 0)
    const fees = divide(Math.min(opening, sumInterest), interest)
    const principal = bonds.map((b) => (w.day >= b.due ? b.amount : 0)),
      due = principal.reduce((a, b) => a + b, 0)
    const paid = divide(Math.max(0, Math.min(opening - sumInterest, due)), principal)
    let writeoff = 0
    for (let i = 0; i < bonds.length; i++) {
      const b = bonds[i]!
      const home = w.cities[b.city - 1]!
      const lender =
        home.groups.find((g) => g.id === b.group) || home.groups.find((g) => g.n) || home.groups[0]
      if (!lender) throw Error('债权人记录缺失')
      const debit = fees[i]! + paid[i]!
      lender.cash += debit
      lender.interest += fees[i]!
      p.treasury -= debit
      p.debtService += debit
      b.amount -= paid[i]!
      p.debt -= paid[i]!
      b.late = fees[i]! < interest[i]! || paid[i]! < principal[i]! ? b.late + 1 : 0
      if (b.late >= 3) {
        writeoff += b.amount
        p.debt -= b.amount
        b.amount = 0
      }
    }
    p.bonds = bonds.filter((b) => b.amount > 0)
    if (writeoff > 0) {
      p.defaultUntil = w.day + 720
      emit(w, 'default', {
        polity: p.id,
        nameAtTime: p.name,
        settlement: p.capital,
        before: p.debt + writeoff,
        after: p.debt,
        reason: '连续三月未能足额清偿债务',
        severity: 2,
      })
    }
  }
  if (!known(p, 'banking') || p.defaultUntil >= w.day || !loc.some((s) => s.financeUsed > 0)) return
  const window = p.taxHistory.reduce((a: number, b: number) => a + b, 0)
  let ceiling = Math.max(0, Math.floor(window / 2) - p.debt)
  if (!ceiling) return
  let gap = 0
  for (const s of loc) for (const g of s.groups) gap += Math.max(0, g.n * s.price.food! - g.cash)
  gap = Math.max(0, gap - p.treasury)
  if (!gap) return
  for (const s of loc)
    for (const g of s.groups) {
      const amount = Math.min(ceiling, gap, Math.floor(g.cash * 0.1), g.cash - 3 * s.price.food! * g.n)
      if (amount > 0 && g.n > 0) {
        g.cash -= amount
        p.treasury += amount
        p.debt += amount
        p.issuedDebt += amount
        p.bonds.push({ city: s.id, group: g.id, amount, due: w.day + 720, late: 0 })
        ceiling -= amount
        gap -= amount
      }
    }
}
function give(c: Group[], money: number, weights: number[], key: string) {
  if (!money) return 0
  if (c.length === 1 && weights[0]) {
    const g = c[0]!
    g.cash += money
    g[key] += money
    return money
  }
  const portions = divide(
    money,
    weights,
    c.map((g) => g.id),
  )
  let paid = 0
  for (let i = 0; i < c.length; i++) {
    const g = c[i]!,
      share = portions[i]!
    g.cash += share
    g[key] += share
    paid += share
  }
  return paid
}
function purchase(s: Settlement, p: Polity, k: string, budget: number, qty: number, usage = 'consumed') {
  const bill = getAccount(s, k)
  const q = Math.min(qty, s.stock[k]!, mul(budget, 1000, s.price[k]!))
  const paid = mul(q, s.price[k]!, 1000, true)
  if (q > 0) {
    p.treasury -= paid
    s.cash += paid
    s.stock[k]! -= q
    bill[usage] += q
    bill.government = (bill.government || 0) + q
  }
  return { q, paid }
}
function government(w: World, p: Polity, loc: Settlement[]) {
  const tax = loc.reduce((t, c) => t + c.tradeTax, 0)
  const initial = p.treasury - tax
  debtService(w, p, loc, initial)
  const B = Math.max(
    0,
    Math.min(initial, p.taxReceipts + Math.floor(initial / 12)) - p.debtService + p.issuedDebt,
  )
  const law = p.policy
  const welfare = times(B, law.welfareShare),
    ubi = times(welfare, law.ubiShare)
  const members: Group[] = [],
    shortfall: number[] = [],
    pop: number[] = []
  for (const c of loc) {
    pop.push(c.n)
    for (const g of c.groups)
      if (g.n) {
        members.push(g)
        shortfall.push(
          Math.max(0, g.n * c.price.food! - g.cash) + Math.ceil((1 - c.coverage) * g.n * c.price.food!),
        )
      }
  }
  p.budget = B
  p.welfareBudget = welfare
  p.welfarePaid = 0
  p.educationPaid = 0
  p.soldierPay = 0
  p.taxReceipts = tax
  const universal = give(
    members,
    ubi,
    members.map((g) => g.n),
    'subsidy',
  )
  const targeted = give(
    members,
    Math.min(
      welfare - ubi,
      shortfall.reduce((x, y) => x + y, 0),
    ),
    shortfall,
    'subsidy',
  )
  p.treasury -= universal + targeted
  p.welfarePaid = universal + targeted
  const education = divide(times(B, law.educationShare), pop)
  const military = divide(times(B, law.militaryShare), pop)
  const infra = divide(times(B, law.infrastructureShare), pop)
  p.corruptPaid = 0
  for (let i = 0; i < loc.length; i++) {
    const s = loc[i]!
    s.soldierPay = 0
    s.educationPaid = 0
    s.study = 0
    s.publicBuild = 0
    if (!B) continue
    const school = purchase(s, p, 'education', education[i]!, 10 * s.n)
    const roads = purchase(s, p, 'housing', infra[i]!, s.n * 5, 'installed')
    const arms = known(p, 'metallurgy') ? 'arms' : 'tools'
    const supply = purchase(
      s,
      p,
      arms,
      military[i]!,
      Math.max(0, Math.min(5 * s.n, 25 * s.n - s.arsenal)),
      'military',
    )
    const pay = Math.min(military[i]! - supply.paid, s.army * 2300)
    if (pay) {
      s.soldierPay = give(
        s.groups,
        pay,
        s.groups.map((g) => g.n),
        'wages',
      )
      p.treasury -= s.soldierPay
      p.soldierPay += s.soldierPay
    }
    s.arsenal += supply.q
    s.study = school.q
    s.educationPaid = school.paid
    p.educationPaid += school.paid
    s.publicBuild = roads.q
    const diverted = times(school.paid + roads.paid + supply.paid, law.corruption || 0)
    if (diverted) {
      const g = s.groups.find((g) => g.n && g.role === '业主') || s.groups.find((g) => g.n)!
      s.cash -= diverted
      g.cash += diverted
      g.dividend += diverted
      p.corruptPaid += diverted
    }
  }
}
function distribute(s: Settlement, key: string, amount: number, weights: number[], free: boolean) {
  if (!(amount > 0)) return 0
  const c = s.groups
  const split = divide(
    amount,
    weights,
    c.map((g) => g.id),
  )
  let issued = 0
  for (let i = 0; i < c.length; i++) {
    const g = c[i]!,
      q = split[i]!
    if (!q) continue
    if (!free) {
      const paid = mul(q, s.price[key]!, 1000, true)
      g.cash -= paid
      s.cash += paid
    }
    if (key === 'food') g.food += q
    issued += q
  }
  s.stock[key]! -= issued
  const a = getAccount(s, key)
  a.consumed += issued
  if (free) a.free += issued
  return issued
}
function consumers(w: World, p: Polity, s: Settlement) {
  const free = p.kind === 'band' ? 1 : clip(1 - Math.max(0, w.day - (p.stateDay ?? -10000)) / 720)
  const all = s.groups
  const mouths = s.n * 1000
  const grant = Math.min(s.stock.food!, times(mouths, free))
  distribute(
    s,
    'food',
    grant,
    all.map((g) => g.n),
    true,
  )
  if (free < 1) {
    const deficits = all.map((g) => Math.max(0, g.n * 1000 - g.food - mul(g.cash, 1000, s.price.food!)))
    const aid = Math.min(
      Math.floor(0.1 * s.stock.food!),
      deficits.reduce((a, b) => a + b, 0),
    )
    distribute(s, 'food', aid, deficits, true)
  }
  let delivered = 0,
    need = 0
  s.financeUsed = 0
  for (const k of consumption) {
    const a = s.ledger[k]
    if (!a && !s.stock[k]) continue
    const report = a || getAccount(s, k)
    const price = s.price[k]!
    const required = all.map((g) =>
      Math.max(0, needs[k] * g.n - (k === 'food' ? g.food : k === 'education' ? mul(s.study, g.n, s.n) : 0)),
    )
    const intended = required.map((q, i) => Math.min(q, mul(all[i]!.cash, 1000, price)))
    report.payable = intended.reduce((x, y) => x + y, 0)
    if (s.stock[k] && report.payable) distribute(s, k, Math.min(s.stock[k]!, report.payable), intended, false)
    if (k !== 'food') {
      delivered += Math.min(needs[k] * s.n, report.consumed) * base[k]
      need += needs[k] * s.n * base[k]
    }
    if (k === 'finance') s.financeUsed = report.consumed
  }
  s.coverage = fixed(clip(s.ledger.food.consumed / mouths))
  s.living = need ? fixed(clip(delivered / need)) : 0.5
  s.housingService = fixed(clip((s.ledger.housing?.consumed || 0) / (12 * s.n)))
  s.damage += 1 - s.housingService
  if (s.housing < 1.25 * s.n && s.stock.housing! > 0 && s.housingService >= 1) {
    const qty = Math.min(s.n * 4, s.stock.housing!)
    s.housing = fixed(s.housing + qty / 200)
    s.stock.housing! -= qty
    getAccount(s, 'housing').installed += qty
  }
  if (known(p, 'automation') && s.stock.robots! > 0) {
    const cap = Math.min(p.mod.automation!, p.policy.automationCap)
    const qty = Math.min(
      s.stock.robots!,
      Math.max(0, Math.ceil((cap * s.workSupply) / 8) - s.installedRobots),
    )
    s.installedRobots += qty
    getAccount(s, 'robots').installed += qty
    s.stock.robots! -= qty
  }
  s.infra = fixed(clip(s.infra + Math.min(0.005, s.publicBuild / s.n / 1000) - 0.0005))
  s.schooling = fixed(clip((s.ledger.education?.consumed || 0) / (10 * s.n)))
  s.literacy = fixed(
    clip(
      s.literacy +
        (1 - s.literacy) * 0.004 * s.schooling * (1 + p.mod.education!) -
        (1 - s.schooling) * s.literacy * 0.0002,
    ),
  )
  const care = clip((s.ledger.care?.consumed || 0) / (10 * s.n))
  s.health = fixed(clip(p.mod.health! * 0.5 + care * 0.5))
  for (const g of all)
    if (g.n > 0) {
      g.exposure = fixed(g.exposure + clip(g.food / (g.n * 1000)))
      g.care = fixed(g.care + s.health)
      g.months++
    }
}
function payouts(s: Settlement, p: Polity) {
  const law = p.policy
  const floor = Math.min(s.n * 500, Math.floor(s.cash / 5))
  s.basket = fixed(s.price.food! + 0.02 * s.price.cloth! + 0.012 * s.price.housing!)
  s.priceIndex = fixed(s.basket / 1088)
  const weights = s.groups.map((g) => g.n)
  const labor = divide(s.humanWork, weights)
  const wage = labourWeights(s, labor)
  const target = times(
    wage.reduce((x, y) => x + y, 0),
    0.23 * s.priceIndex,
  )
  const skilled = give(s.groups, Math.min(s.cash - floor, target), wage, 'wages')
  s.cash -= skilled
  s.payroll = skilled
  s.wageRate = s.humanWork ? mul(skilled, 1000, s.humanWork) : 0
  const total = times(Math.max(0, s.cash - floor - s.importsDue), 0.8)
  if (law.ownership === 'public' || p.system === 'common') {
    s.cash -= total
    p.treasury += total
  } else {
    const owner = law.ownership === 'private' && s.groups.some((g) => g.n && g.role === '业主')
    // Private land, workshop and trading shares are household property. Owners
    // have three times the per-capita stake, merchants have one and a half.
    s.cash -= give(
      s.groups,
      total,
      owner ? s.groups.map((g) => g.n * (g.role === '业主' ? 6 : g.role === '商贸' ? 3 : 2)) : weights,
      'dividend',
    )
  }
  let earned = 0
  for (const g of s.groups) {
    const taxable = g.dividend + g.wages + g.freight
    const levy = Math.min(g.cash, times(taxable, law.taxRate))
    g.cash -= levy
    p.treasury += levy
    p.taxReceipts += levy
    g.tax = levy
    g.income = taxable + g.subsidy + g.interest - levy
    if (g.n) earned += g.income
  }
  s.inKind = s.ledger.food.free
  s.realIncome = fixed(earned / s.n / s.basket)
  s.inequality = inequality(s.groups, s.n, earned)
  s.earned = earned
}
function labourWeights(s: Settlement, labor: number[]) {
  return s.groups.map((g, i) => {
    g.labor = labor[i]!
    return g.labor * (g.role === '学者' ? 15 : g.role === '工匠' ? 13 : 10)
  })
}
export function inequality(groups: Group[], n: number, total: number) {
  if (!n || !total || groups.length < 2) return 0
  const rows = groups.filter((g) => g.n).sort((a, b) => a.income / a.n - b.income / b.n || a.id - b.id)
  let area = 0,
    y = 0
  for (const g of rows) {
    const next = y + g.income / total
    area += ((next + y) * g.n) / n
    y = next
  }
  return fixed(clip(1 - area))
}
export function finance(w: World, p: Polity, loc: Settlement[]) {
  government(w, p, loc)
  for (const s of loc) {
    consumers(w, p, s)
    payouts(s, p)
  }
  if (known(p, 'spaceflight')) {
    const before = loc.map((c) => [c.stock.food!, c.stock.orbital!, c.stock.power!])
    advanceSpace(w, p, loc)
    for (let i = 0; i < loc.length; i++) {
      const c = loc[i]!
      let j = 0
      for (const key of ['food', 'orbital', 'power']) {
        const spent = before[i]![j++]! - c.stock[key]!
        if (spent > 0) getAccount(c, key).project += spent
      }
    }
  }
  roll(p.taxHistory, p.taxReceipts)
}
export function closeBooks(w: World, s: Settlement) {
  const p = owner(w, s)
  let real = 0,
    nominal = 0
  const task = Object.keys(s.ledger)
  for (const k of Object.keys(s.stock)) if (s.stock[k]! > 0 && !s.ledger[k]) task.push(k)
  for (const k of task) {
    const a = getAccount(s, k)
    const [loss, carry] = spoil(s.stock[k]!, losses[k], p.mod.spoilage!, s.lossCarry[k] || 0)
    if (carry || s.lossCarry[k]) s.lossCarry[k] = carry
    a.loss = loss
    s.stock[k]! -= loss
    a.closing = money(s.stock[k]!, s.name + k)
    a.supply = a.opening + a.produced + a.imports
    a.demand =
      (a.payable || 0) +
      a.free +
      (a.government || 0) +
      a.input +
      a.exports +
      a.project +
      a.transport +
      a.military +
      Math.max(a.target, a.installed) +
      Math.max(0, a.ordered - a.imports - (k === 'food' ? a.ordered : 0))
    a.nextPrice = quote(a.demand, a.supply, s.price[k]!, base[k])
    s.price[k] = a.nextPrice
    if (
      a.supply !==
      a.closing +
        a.loss +
        a.consumed +
        a.input +
        a.exports +
        a.installed +
        a.military +
        a.transport +
        a.project
    )
      throw Error('SIM_INVALID 物资不守恒 ' + s.id + ' ' + k + ' ' + w.day)
    const value = a.produced - a.input - a.transport
    real += Math.sign(value) * mul(Math.abs(value), base[k], 1000)
    nominal += Math.sign(value) * mul(Math.abs(value), a.price, 1000)
  }
  s.gdp = fixed((real + s.freightIncome) / 1000)
  s.nominalGdp = fixed((nominal + s.freightIncome) / 1000)
  s.yearGdp = fixed(s.yearGdp + s.gdp)
  s.nominalYearGdp = fixed(s.nominalYearGdp + s.nominalGdp)
  roll(s.netFood, s.ledger.food.imports - s.ledger.food.exports)
  roll(s.monthFood, s.coverage)
  const house = clip(s.housing / s.n)
  const H = clip(
    0.18 +
      0.46 * s.coverage +
      0.18 * s.living +
      0.1 * s.health +
      0.08 * house -
      0.18 * s.unemployment -
      0.1 * s.inequality -
      0.15 * Number(!!s.war),
  )
  s.happiness = fixed(0.8 * s.happiness + 0.2 * H)
  s.unrest = fixed(
    0.85 * s.unrest +
      0.15 *
        clip(0.55 * (1 - s.happiness) + 0.3 * (1 - s.coverage) + 0.2 * s.inequality + 0.2 * s.unemployment),
  )
  const Q =
    0.4 * s.coverage +
    0.2 * (1 - s.unemployment) +
    0.15 * s.happiness +
    0.15 * clip(s.realIncome / 2) +
    0.1 * clip((s.capacity - s.n) / s.n) -
    0.4 * Number(!!s.war)
  roll(s.qValues, fixed(Q), 3)
  s.settled = s.coverage >= 0.95 ? s.settled + 1 : 0
  s.industrial = s.nonfood >= 0.25 ? s.industrial + 1 : 0
  s.shortage = s.coverage < 0.8 ? s.shortage + 1 : 0
  s.recovery = s.coverage >= 0.95 ? s.recovery + 1 : 0
  if (s.shortage >= 3 && !s.famine) {
    const cause =
      s.port && !s.open
        ? '港口人为关闭'
        : s.ledger.food.payable < s.n * 1000 - s.ledger.food.free
          ? '家庭购买力不足'
          : s.bottleneck || '口粮补给未能覆盖当月需求'
    const route = w.routes.find((r) => r.blocked && (r.a === s.id || r.b === s.id) && r.cutEvent)
    s.famineEvent = emit(w, 'famine', {
      settlement: s.id,
      polity: p.id,
      region: s.region,
      nameAtTime: s.name,
      before: 0.8,
      after: s.coverage,
      reason: '连续三月口粮覆盖低于八成 · ' + cause,
      parents: route ? [route.cutEvent] : [],
      severity: 2,
    })
    s.famine = true
  }
  if (s.famine) s.starvationMonths++
  if (s.recovery >= 3 && s.famine) {
    emit(w, 'relief', {
      settlement: s.id,
      region: s.region,
      polity: p.id,
      nameAtTime: s.name,
      before: 0.95,
      after: s.coverage,
      reason: '口粮覆盖连续三月恢复至九成五以上',
      parents: [s.famineEvent],
      severity: 1,
    })
    s.famine = false
  }
}
