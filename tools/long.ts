import { createWorld, advanceOneDay, invariant, population } from '../src/sim/core'
import { metrics } from '../src/sim/metrics'
import { canonicalState, rulesHash, snapshot, pack } from '../src/archive/codec'
import { existsSync, writeFileSync, mkdirSync, appendFileSync, readFileSync } from 'node:fs'
import { serialize, deserialize } from 'node:v8'
import os from 'node:os'
import { people, cashTotal } from '../src/sim/economy'
import type { World } from '../src/sim/state'
const which = process.argv[2] || 'all'
mkdirSync('reports', { recursive: true })
const env = { engine: process.version, cpu: os.cpus()[0]?.model, ram: os.totalmem(), rulesHash }
function run(size: string, seed: number, years: number, founders = 50) {
  const name = 'reports/' + size + '-' + seed + '-' + years
  const start = performance.now(),
    file = name + '.log',
    backup = name + '.checkpoint'
  const resume = existsSync(backup) && process.env.RESUME === '1'
  const w: World = resume
    ? deserialize(readFileSync(backup))
    : createWorld('dawn', { size, seed, founders, initialPeople: founders * 100 })
  if (!resume)
    writeFileSync(
      file,
      JSON.stringify({ ...env, config: w.config, target: years * 360, initMs: performance.now() - start }) +
        '\n',
    )
  const times: number[] = []
  let famine = 0,
    splits = 0,
    peak = 0
  const t0 = performance.now(),
    day0 = w.day
  while (w.day < years * 360 && !w.extinct && !w.seaWarning) {
    const last = w.events.length,
      month = (w.day + 1) % 30 === 0,
      t = month ? performance.now() : 0
    advanceOneDay(w)
    if (month) {
      times.push(performance.now() - t)
      for (let j = last; j < w.events.length; j++) {
        const e = w.events[j]!
        if (e.type === 'famine') famine++
        if (e.type === 'split') splits++
      }
    }
    if (w.day % 3600 === 0 || w.extinct) {
      const { pop, stock, gdp, states, bands, tech, trade, happiness } = metrics(w)
      peak = Math.max(peak, process.memoryUsage().rss)
      const row = {
        day: w.day,
        pop,
        stock,
        gdp,
        states,
        bands,
        tech,
        trade,
        happiness,
        splits,
        famine,
        settlements: w.cities.length,
        people: w.people.length,
        first: Object.keys(w.first).length,
        peak,
        daysPerSec: Math.round(((w.day - day0) * 1000) / (performance.now() - t0)),
      }
      appendFileSync(file, JSON.stringify(row) + '\n')
      if (w.day % 36000 === 0) {
        writeFileSync(backup, serialize(w))
        console.log(name, row.day, row.pop, row.settlements, row.daysPerSec)
      }
    }
  }
  const elapsed = performance.now() - t0
  let compressed = 0
  times.sort((a, b) => a - b)
  const summary = {
    seed,
    day: w.day,
    extinct: !!w.extinct,
    daysPerSec: ((w.day - day0) * 1000) / elapsed,
    ms: elapsed,
    p95Month: times[Math.floor(times.length * 0.95)],
    peak,
    root: snapshot(w, (_, bytes) => {
      compressed += pack(bytes).packedBytes
    }).root,
    compressed,
    pop: population(w),
    events: w.events.length,
    people: w.people.length,
    cities: w.cities.length,
    first: w.first.state,
  }
  appendFileSync(file, JSON.stringify(summary) + '\n')
  console.log(summary)
  if (!w.extinct && w.day !== years * 360) throw Error('运行受阻')
}
function stress() {
  const w = createWorld('dawn', { size: 'large', founders: 300, initialPeople: 30000 })
  for (const n of [300, 3000, 10000]) {
    while (w.cities.length < n) {
      const c = structuredClone(w.cities[w.cities.length % 300]!)
      c.id = w.cities.length + 1
      c.groups.forEach((g) => (g.id = ++w.ids.group!))
      w.cities.push(c)
    }
    let left = 1e10
    for (const c of w.cities) {
      const x = Math.floor(left / (n - c.id + 1))
      people(w, c, x - c.n)
      left -= x
    }
    while (w.people.length < 10000) {
      const p = structuredClone(w.people[0]!)
      p.id = w.people.length + 1
      p.dead = 0
      w.people.push(p)
    }
    w.initialCash = cashTotal(w)
    w.highWater = 1e10
    w.issued = 0
    invariant(w)
    const start = performance.now()
    for (let i = 0; i < 30; i++) advanceOneDay(w)
    invariant(w)
    const result = {
      ...env,
      n,
      pop: population(w),
      people: w.people.length,
      ms: performance.now() - start,
      ram: process.memoryUsage().rss,
      root: canonicalState(w),
    }
    console.log(result)
    appendFileSync('reports/stress.log', JSON.stringify(result) + '\n')
  }
}
if (which === 'all' || which === 'small') run('small', 20261226, 10000, 6)
for (let i = 0; i < 3; i++) if (which === 'all' || which === String(i)) run('standard', 20261226 + i, 500)
if (which === 'all' || which === 'bench') {
  run('small', 713, 30)
  run('standard', 20261226, 100)
  run('large', 20261226, 1)
}
if (which === 'all' || which === 'stress') stress()
