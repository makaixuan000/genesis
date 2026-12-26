import type { World, Row } from './state'
import { alive } from './state'
import { headwaters } from './geo'
import { check, integer, inputs } from './config'
import { applyCommand, advanceOneDay, createWorld } from './core'
import { metrics } from './metrics'
import { canonicalState, engine, rulesHash } from '../archive/codec'
export { templates, interpolate, compare } from './experimentData'
export function variant(w: World, kind: number, target = 1, value?: number) {
  const s = w.cities[target - 1]
  check(s?.n, '目标聚落不存在')
  const p = w.polities[s.polity - 1]!
  switch (kind) {
    case 0: {
      const regionIds = headwaters(w, s.region)
      check(regionIds.length, '未找到上游')
      return [{ op: 'weather', regionIds, rainFactor: value ?? 0.25, days: 720 }]
    }
    case 1:
      return [{ op: 'port', settlement: s.id, open: false, days: 360 }]
    case 2:
      return [{ op: 'world', set: { warAllowed: false } }]
    case 3:
      return [
        { op: 'policy', polity: p.id, set: { educationShare: p.policy.educationShare + 0.05 }, lock: true },
      ]
    case 4:
      return [
        {
          op: 'policy',
          polity: p.id,
          set: { ownership: ['shared', 'public', 'private'][value ?? 0] },
          lock: true,
        },
      ]
    case 5: {
      const a = w.people[p.leader - 1]
      check(a && alive(a), '没有在任领袖')
      return [
        {
          op: 'person',
          personId: a.id,
          set: { administration: a.administration + (a.administration === 100 ? -1 : 1) },
        },
      ]
    }
    default:
      return []
  }
}
function measure(w: World, target: number) {
  const m = metrics(w),
    s = w.cities[target - 1]
  m.inventions = Object.keys(w.inventions).length
  if (w.day < 30)
    for (const k of [
      'gdp',
      'perCapita',
      'consumption',
      'trade',
      'military',
      'unemployment',
      'realIncome',
      'inequality',
    ])
      m[k] = null
  if (!s?.n)
    return { ...m, localStock: null, localFood: null, localMoves: null, localImports: null, rain: null }
  const c = metrics(w, target),
    p = w.polities[s.polity - 1]!
  let sea = 0,
    land = 0,
    territory = 0
  for (const r of w.routes)
    if (s.id === r.a || s.id === r.b)
      for (const v of r.shipments)
        if (v.to === s.id && v.good === 'food') {
          if (r.sea) sea += v.qty
          else land += v.qty
        }
  for (const r of w.regions) if (r.polity === s.polity) territory++
  const monthly = !!s.ledger.food
  return {
    ...m,
    localStock: c.stock,
    localFood: monthly ? c.consumption : null,
    localMoves: w.day >= 90 ? c.migration : null,
    localImports: monthly ? c.imports : null,
    localPrice: c.price,
    rain: w.regions[s.region - 1]?.rain,
    water: w.regions[s.region - 1]?.W,
    seaImports: monthly ? sea / 1000 : null,
    landImports: monthly ? land / 1000 : null,
    partnerIncome: w.preset === 'strait' && w.day >= 30 && w.cities[6]?.n ? w.cities[6].realIncome : null,
    localHunger: s.starvationMonths,
    localLiteracy: s.literacy,
    educationPaid: monthly ? s.educationPaid / 1000 : null,
    welfarePaid: monthly ? p.welfarePaid / 1000 : null,
    techCount: p.tech.length,
    territory,
  }
}
export async function experiment(
  base: World,
  params: Row,
  progress: (x: Row) => void,
  interrupted: () => boolean,
  keep?: (w: World, record: Row) => void,
) {
  const { kind, target = 1, days, count = 1, variants = 1, start = 0, custom } = params
  integer(days, 1, 3600000)
  integer(count, 1, 100)
  integer(variants, 1, 3)
  integer(start, 0, 3600000)
  const rows: Row[] = (params.rows || []).filter((r: Row) => !r.error)
  for (let i = 0; i < count; i++) {
    await new Promise((r) => setTimeout(r, 0))
    check(!interrupted(), '任务已取消')
    const seed = (base.seed + i) % 4294967296
    if (
      Array.from({ length: variants + 1 }, (_, group) => group).every((group) =>
        rows.some((r) => r.seed === seed && r.group === group),
      )
    )
      continue
    let origin: World
    try {
      origin = params.batch ? createWorld(base.preset, { ...inputs(base.config), seed }) : base
      while (origin.day < start && params.batch) {
        advanceOneDay(origin)
        if (origin.day % 180 === 0) {
          await new Promise((r) => setTimeout(r, 0))
          check(!interrupted(), '任务已取消')
        }
        check(!origin.seaWarning && !origin.extinct, '到达干预日之前已停止')
      }
    } catch (e) {
      if (interrupted()) throw e
      for (let group = 0; group <= variants; group++)
        if (!rows.some((r) => r.seed === seed && r.group === group)) {
          const record = {
            group,
            seed,
            error: String(e),
            engine,
            rulesHash,
            start,
            config: { ...base.config, seed },
          }
          rows.push(record)
          progress({ record, group, seed })
        }
      continue
    }
    const initial = canonicalState(origin)
    for (let group = 0; group <= variants; group++) {
      if (rows.some((r) => r.seed === seed && r.group === group && !r.error)) continue
      await new Promise((r) => setTimeout(r, 0))
      check(!interrupted(), '任务已取消')
      const record: Row = {
        seed,
        group,
        initial,
        start: origin.day,
        config: origin.config,
        engine,
        rulesHash,
        changes: [],
        curve: [],
        decisions: [],
      }
      try {
        check(origin.cities[target - 1]?.n, '目标聚落不存在，无法配对')
        const changes = group
          ? kind === 4 && params.ubi
            ? [
                {
                  op: 'policy',
                  polity: origin.cities[target - 1]!.polity,
                  set: { ubiShare: [0, 0.5, 1][group - 1] },
                  lock: true,
                },
              ]
            : (custom?.[group - 1] ??
              variant(
                origin,
                kind,
                target,
                kind === 0 ? [0.25, 0.5, 0.75][group - 1] : kind === 4 ? group - 1 : undefined,
              ))
          : []
        record.changes = changes
        const w = changes.length ? applyCommand(origin, changes) : structuredClone(origin)
        record.curve.push(measure(w, target))
        let last = performance.now(),
          lastReport = 0,
          prior = ''
        const period = Math.max(30, 30 * Math.ceil(days / (params.batch ? 5400 : 18000)))
        while (w.day < origin.day + days) {
          advanceOneDay(w)
          if (w.day % period === 0) record.curve.push(measure(w, target))
          if (kind === 5 && w.day % 90 === 0) {
            const p = w.polities[w.cities[target - 1]!.polity - 1]
            const current = JSON.stringify([
              p?.id,
              p?.system,
              p?.lastCouncil?.choice,
              Object.keys(p?.policy || {})
                .sort()
                .map((k) => p!.policy[k]),
            ])
            if (current !== prior) {
              record.decisions.push([w.day, current])
              prior = current
            }
          }
          check(!w.seaWarning && !w.extinct, '样本在第 ' + w.day + ' 日停止')
          if (performance.now() - last > 16) {
            if (last - lastReport > 300) {
              progress({ seed, group, done: w.day - origin.day, total: days, index: i })
              lastReport = last
            }
            await new Promise((r) => setTimeout(r, 0))
            check(!interrupted(), '任务已取消')
            last = performance.now()
          }
        }
        record.last = measure(w, target)
        record.root = canonicalState(w)
        if (record.curve.at(-1).day !== w.day) record.curve.push(record.last)
        keep?.(w, record)
      } catch (err) {
        if (interrupted()) throw err
        record.error = String(err)
      }
      rows.push(record)
      progress({ record, group, seed })
    }
  }
  return rows
}
