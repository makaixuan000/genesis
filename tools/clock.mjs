// npm run build && node tools/clock.mjs [dist]
// Run against a root-path production build. UI and isolated protocol tests use
// separate temporary contexts. The Node reference reads the TS source via Vite's
// SSR loader without listening on a port or using a synthetic clock.
import { createServer as createLoader } from 'vite'
import { chromium } from 'playwright'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

const root = resolve(process.argv[2] || 'dist')
const edition = JSON.parse(await readFile(resolve(root, 'version.json'), 'utf8'))
const examples = JSON.parse(await readFile('spec/scenarios.json', 'utf8'))
const loader = await createLoader({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
})
const core = await loader.ssrLoadModule('/src/sim/core.ts')
const codec = await loader.ssrLoadModule('/src/archive/codec.ts')
const { headwaters } = await loader.ssrLoadModule('/src/sim/geo.ts')
const { cursor } = await loader.ssrLoadModule('/src/sim/config.ts')
await loader.close()
const { canonicalState, canonical, hash } = codec
const evidence = {
  edition,
  html: hash(await readFile(resolve(root, 'index.html'))),
  measuredUTC: new Date(),
  rulesHash: codec.rulesHash,
  node: process.version,
  steps: [],
  errors: [],
  ok: false,
}
await mkdir('reports', { recursive: true })
function note(step, details = {}) {
  evidence.steps.push({ step, ...details })
  console.log(step, JSON.stringify(details))
}
const mime = {
  '.html': 'text/html;charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}
const server = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    // This empty document hosts an independent Worker client, never injected into the game.
    if (path === '/clock-test.html') {
      res.writeHead(200, { 'content-type': mime['.html'] })
      res.end('<!doctype html><title>Worker contract test</title><link rel="icon" href="data:,">')
      return
    }
    const target = resolve(root, '.' + (path === '/' ? '/index.html' : path))
    if (!target.startsWith(root + sep) || !mime[extname(target)]) throw Error()
    const bytes = await readFile(target)
    res.writeHead(200, {
      'content-type': mime[extname(target)],
      'cache-control': 'no-store',
    })
    res.end(bytes)
  } catch {
    evidence.errors.push('HTTP 404 ' + req.url)
    res.writeHead(404)
    res.end()
  }
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port + '/'
let browser, workerUrl, active
const button = (p, name) => p.getByRole('button', { name, exact: typeof name === 'string' })
const click = (p, name) => button(p, name).click()
async function page() {
  const p = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 1600, height: 1000 },
    acceptDownloads: true,
  })
  active = p
  p.setDefaultTimeout(20000)
  p.on('pageerror', (e) => evidence.errors.push(e.message))
  p.on('console', (e) => {
    if (e.type() === 'error') evidence.errors.push(e.text().slice(0, 240))
  })
  p.on('response', (r) => {
    if (r.status() >= 400) evidence.errors.push([r.status(), new URL(r.url()).pathname])
  })
  return p
}
async function idle(p, d, history = false) {
  const status = (history ? '回看中' : '已暂停') + '\\s*第 ' + d + ' 日'
  const clock = p.locator('.gameBottom .time').filter({ hasText: new RegExp(status) })
  await clock.waitFor({ timeout: 60000 })
  await p.locator('.working').waitFor({ state: 'hidden' })
  return clock.innerText()
}
async function archive(p, w) {
  await click(p, '存档')
  const [download] = await Promise.all([p.waitForEvent('download'), click(p, '下载存档')])
  const bytes = await readFile(await download.path())
  await download.delete()
  await click(p.getByRole('dialog'), '关闭')
  const { blocks, m } = codec.openEnvelope(bytes)
  const book = codec.parse(codec.unpack(blocks.get(m.indexBlock)))
  const active = book.lines.find((l) => l.id === book.active)
  const actual = codec.decode(active.points.at(-1).snap, (id) => blocks.get(id))
  assert.equal(canonicalState(actual), canonicalState(w), 'UI export day ' + w.day)
  assert.equal(hash(canonical(actual.events)), hash(canonical(w.events)))
  assert.equal(hash(canonical(actual.years)), hash(canonical(w.years)))
  return {
    day: actual.day,
    root: canonicalState(actual),
    months: actual.months.length,
    events: actual.events.length,
  }
}
async function stops(p, conditions) {
  await click(p, /^暂停条件/)
  const dlg = p.getByRole('dialog')
  if (await button(dlg, '清空条件').count()) await click(dlg, '清空条件')
  for (const v of conditions) {
    if (v === 'month') await click(dlg, '每月暂停')
    else if (v === 'state') await click(dlg, '首个国家成立')
    else {
      await click(dlg, '到指定日')
      await dlg.getByLabel('目标日').fill(String(v))
    }
    await click(dlg, '添加条件')
  }
  await click(dlg, '保存条件')
}
async function ui() {
  const p = await page(),
    w = core.createWorld('river')
  // Capture actual deliveries to test stale transport responses after a real world switch.
  // No edits to game state, time, IndexedDB, input requests or Worker replies.
  await p.addInitScript(() => {
    const RealWorker = window.Worker,
      tracker = (window.clockTest = { frames: 0 })
    window.Worker = class extends RealWorker {
      constructor(...args) {
        super(...args)
        this.addEventListener('message', ({ data: r }) => {
          if (tracker.replaying) return
          if (r.kind === 'FRAME') {
            tracker.frames++
            if (!tracker.earliest && r.world.day === 0) tracker.earliest = r
            if (r.world.preset === 'strait' && r.world.day === 0) tracker.olderFrame = r
            tracker.latest = this
            tracker.session = r.session
          }
          if (r.kind === 'ACK' && r.at?.day === 0 && !tracker.oldAck) tracker.oldAck = r
        })
      }
    }
  })
  await p.goto(base)
  await click(p, /开始观察.*河湾初火/)
  await idle(p, 0)
  workerUrl = p
    .workers()
    .find((t) => t.url().includes('world.worker'))
    ?.url()
  assert(workerUrl && workerUrl.startsWith(base))
  evidence.workerPath = new URL(workerUrl).pathname
  evidence.workerBuild = hash(await readFile(resolve(root, '.' + evidence.workerPath)))
  for (const [speed, d, conditions] of [
    ['1', 1, [1]],
    ['10', 10, [10]],
    ['30', 30, [30]],
    ['360', 60, ['month']],
    ['3600', 90, null],
    ['极速', 120, null],
  ]) {
    if (conditions) await stops(p, conditions)
    await click(p, speed)
    await p
      .locator('.speed .active')
      .filter({ hasText: new RegExp('^' + speed + '$') })
      .waitFor()
    const t = performance.now()
    await click(p, '播放')
    const text = await idle(p, d)
    if (d > 30) assert.match(text, /每隔 30 日/)
    const uiMs = Math.round(performance.now() - t)
    core.advance(w, d)
    note('C02 档位与整日暂停', { speed, uiMs, ...(await archive(p, w)) })
  }
  await stops(p, [600])
  await click(p, '30')
  await click(p, '播放')
  await p.locator('.gameBottom .time').filter({ hasText: '推演中' }).waitFor()
  await click(p, '360')
  await p.locator('.speed .active').filter({ hasText: /^360$/ }).waitFor()
  await click(p, '暂停')
  const text = await p.locator('.gameBottom .time').filter({ hasText: '已暂停' }).innerText()
  const day = Number(text.match(/第 (\d+) 日/)[1])
  assert(day >= 120 && day < 600)
  core.advance(w, day)
  const a = await archive(p, w),
    t = performance.now()
  await delay(10025)
  const pausedMs = Math.round(performance.now() - t)
  assert(pausedMs >= 10000)
  await idle(p, day)
  const b = await archive(p, w)
  assert.deepEqual(a, b)
  note('C02 播放中换速、手动暂停十秒', { pausedMs, ...b })
  await stops(p, [720, 'state'])
  await click(p, '极速')
  await click(p, '播放')
  const reason = await idle(p, 720)
  assert.match(reason, /到第 720 日/)
  assert.match(reason, /首个国家成立/)
  core.advance(w, 720)
  note('C02 目标日与首次建国同时命中', await archive(p, w))
  await click(p, '到指定日')
  await p.getByLabel('目标日').fill('3600')
  await click(p, '快进并暂停')
  await idle(p, 3600)
  core.advance(w, 3600)
  assert.equal(w.months.length, 120)
  const head = await archive(p, w)
  note('C02 继续高速推演，无重复停止或跳月', head)
  await click(p, '历史')
  await p.getByLabel('目标日').fill('120')
  await click(p, '回看此刻')
  await idle(p, 120, true)
  await archive(p, core.advance(core.createWorld('river'), 120))
  await click(p, '播放')
  await p
    .locator('.gameBottom .time')
    .filter({ hasText: /回看中\s*第 12[1-9] 日/ })
    .waitFor()
  await click(p, '暂停')
  await click(p, '返回现在')
  await idle(p, 3600)
  assert.deepEqual(await archive(p, w), head)
  note('H04 历史播放、暂停并返回原进度', head)
  return p
}
async function stale(p) {
  active = p
  await click(p, '菜单')
  await click(p, '保存并返回首页')
  await click(p, '选择剧场')
  await click(p, /海峡两岸/)
  await idle(p, 0)
  await click(p, '+1 日')
  await idle(p, 1)
  const saved = await p.locator('.worldName').innerText()
  const replay = await p.evaluate(() => {
    const t = window.clockTest
    if (!t.earliest || !t.latest || !t.oldAck || !t.olderFrame) throw Error('缺少真实旧回执')
    t.replaying = true
    // Re-deliver the exact older response after switching between two real worlds.
    for (const data of [t.oldAck, t.earliest, t.olderFrame])
      t.latest.dispatchEvent(new MessageEvent('message', { data }))
    return {
      sessionChanged: t.session !== t.earliest.session,
      priorDay: t.earliest.world.day,
      priorPreset: t.earliest.world.preset,
      sameSession: t.olderFrame.session === t.session,
    }
  })
  await delay(300)
  const now = await p.locator('.worldName').innerText()
  note('C03 切换世界后重投旧 ACK 和旧画面', {
    ...replay,
    before: saved,
    after: now,
  })
  assert(replay.sessionChanged && replay.sameSession)
  assert.match(saved, /海峡两岸/)
  assert.equal(now, saved, '旧会话的投影覆盖了较新的世界')
  await idle(p, 1)
  const current = core.advance(core.createWorld('strait'), 1)
  const before = await archive(p, current)
  const marker = { op: 'mark', name: '双击校验' }
  await click(p, '干预')
  await p.getByLabel('干预类型').selectOption('mark')
  await p.getByPlaceholder('名称', { exact: true }).fill(marker.name)
  await click(p, '预览变化')
  await click(p, '取消预览')
  await click(p, '取消干预')
  assert.deepEqual(await archive(p, current), before)
  await click(p, '干预')
  await p.getByLabel('干预类型').selectOption('mark')
  await p.getByPlaceholder('名称', { exact: true }).fill(marker.name)
  await click(p, '预览变化')
  await button(p, '确认提交').dblclick()
  await p.locator('.gameBottom .time').filter({ hasText: '第 1 日 · 修改 1' }).waitFor()
  await p.locator('.editor').waitFor({ state: 'hidden' })
  const after = await archive(p, core.applyCommand(current, [marker]))
  assert.equal(after.events, before.events + 1)
  note('C03 取消预览不变，真实双击确认只写入一笔', { before, after })
}

async function contract() {
  const p = await page()
  await p.goto(base + 'clock-test.html')
  await p.evaluate((url) => {
    const worker = new Worker(url, { type: 'module' })
    const session = crypto.randomUUID()
    let ticket = 0,
      branch = '',
      lastWrite,
      frame
    const receivers = new Map()
    worker.onmessage = ({ data: r }) => {
      if (r.session !== session) return
      if (r.kind === 'FRAME') {
        frame = { running: r.running, history: r.history, day: r.world.day }
        branch = r.branch
      }
      const sink = receivers.get(r.req)
      if (sink) sink(r)
    }
    window.run = (kind, payload = {}, mode = '') =>
      new Promise((resolve, reject) => {
        const r =
          mode === 'duplicate' ? lastWrite : { ...payload, v: 1, session, branch, req: ++ticket, kind }
        if (kind === 'APPLY' && !mode) lastWrite = r
        const timer = setTimeout(() => {
          receivers.delete(r.req)
          reject(Error('timeout ' + kind))
        }, 60000)
        let cancelled = false
        receivers.set(r.req, (reply) => {
          if (mode === 'cancel' && reply.kind === 'PROGRESS' && !cancelled) {
            cancelled = true
            worker.postMessage({ v: 1, kind: 'CANCEL', targetReq: r.req })
          }
          if (
            reply.kind === 'ERROR' ||
            (kind === 'PLAY' ? reply.kind === 'FRAME' && !reply.running : reply.kind === 'ACK')
          ) {
            clearTimeout(timer)
            receivers.delete(r.req)
            resolve({
              result: reply.result,
              error: reply.detail,
              at: reply.at,
              rev: reply.rev,
              cancelled,
              frame,
            })
          }
        })
        worker.postMessage(r)
      })
  }, workerUrl)
  const send = (kind, payload = {}, mode = '') =>
    p.evaluate((args) => window.run(...args), [kind, payload, mode])
  const run = async (kind, payload = {}, mode = '') => {
    const r = await send(kind, payload, mode)
    assert(!r.error, kind + ' ' + r.error)
    return r
  }
  const compare = async (w, label) => {
    const reference = canonicalState(w)
    const { result: actual, at } = await run('HASH')
    assert.deepEqual(at, cursor(w))
    assert.equal(actual, reference, label + ' day ' + w.day)
    return { day: w.day, seq: w.seq, root: actual }
  }
  for (const scenario of examples) {
    let w = core.createWorld(scenario.preset)
    const start = await run('NEW', { config: w.config })
    assert.equal(start.frame.day, 0)
    const output = [await compare(w, scenario.id)]
    async function advanceTo(d) {
      if (w.day === d) return
      const simulation = run('PLAY', { speed: 'max', until: d })
      core.advance(w, d)
      assert.equal(w.day, d)
      const { frame } = await simulation
      assert.equal(frame.day, d)
      output.push(await compare(w, scenario.id))
    }
    for (const event of scenario.events) {
      await advanceTo(event.day)
      const changes = structuredClone(event.changes)
      for (const c of changes)
        if (c.regionIds === '$headwaters') c.regionIds = headwaters(w, w.cities[0].region)
      const at = { day: event.day, seq: event.seq }
      assert.deepEqual(at, cursor(w))
      if (event.expectError) {
        assert.throws(() => core.applyCommand(w, changes, at), new RegExp(event.expectError))
        const denied = await send('APPLY', { at, changes, root: '' }, 'denied')
        assert.equal(denied.error, event.expectError)
        output.push({
          ...(await compare(w, scenario.id)),
          denied: denied.error,
        })
        continue
      }
      const trial = await run('PREVIEW', { changes, at })
      await compare(w, scenario.id)
      const next = core.applyCommand(w, changes, at)
      assert.equal(trial.result.root, canonicalState(next))
      const request = { changes, at, root: trial.result.root }
      const saved = await run('APPLY', request)
      w = next
      const again = await run('APPLY', {}, 'duplicate')
      assert.equal(again.rev, saved.rev)
      assert.equal(again.result.root, saved.result.root)
      const stale = await send('APPLY', request, 'stale')
      assert.equal(stale.error, 'STALE_CURSOR')
      output.push({
        ...(await compare(w, scenario.id)),
        replayedAck: true,
        stale: stale.error,
      })
    }
    const changed = structuredClone(w)
    if (scenario.id === 'same-day') {
      assert.deepEqual(cursor(w), { day: 30, seq: 2 })
      await advanceTo(31)
      assert.equal(w.seq, 0)
      for (let i = 0; i < 42; i++) await run('HASH')
      const late = await send('APPLY', {}, 'duplicate')
      assert.equal(late.error, 'REQ_EXPIRED')
      note('C03 两次成功、拒绝不加序号、重复回执与过期重投', {
        late: late.error,
        day31: await compare(w, scenario.id),
      })
    }
    if (scenario.id === 'river-branch') {
      await advanceTo(390)
      await advanceTo(1081)
    }
    if (scenario.id === 'strait-lock') for (const d of [60, 390, 391]) await advanceTo(d)
    if (scenario.id === 'rule-once') for (const d of [30, 31]) await advanceTo(d)
    await advanceTo(scenario.until)
    const { result: annual } = await run('YEARBOOK')
    const events = hash(canonical(w.events)),
      years = hash(canonical(w.years))
    assert.equal(hash(canonical(annual.events)), events)
    assert.equal(hash(canonical(annual.years)), years)
    if (scenario.id === 'machine-pair') {
      const cancelled = await send('SEEK', { at: { day: 3599, seq: 0 } }, 'cancel')
      assert.equal(cancelled.cancelled, true)
      assert.match(cancelled.error, /取消/)
      assert.equal(cancelled.frame.history, false)
      await compare(w, '取消后')
      const newer = await run('SEEK', { at: { day: 1470, seq: 0 } })
      assert(newer.frame.history)
      const viewed = await compare(core.advance(changed, 1470), '再次回看')
      await run('RETURN')
      note('H04 在真实进度回报后取消第 3599 日回看，再次回看并返回', {
        reason: cancelled.error,
        viewed,
        head: await compare(w, '返回后'),
      })
    }
    note('生产 Worker 与 Node 内核逐点一致', {
      scenario: scenario.id,
      seed: w.seed,
      output,
      events,
      years,
    })
  }
  await p.close()
}
try {
  browser = await chromium.launch({
    headless: true,
    ...(process.platform === 'win32' ? { channel: 'chrome' } : {}),
  })
  evidence.browser = browser.version()
  const p = await ui()
  await contract()
  await stale(p)
  assert.deepEqual(evidence.errors, [])
  evidence.ok = true
} catch (e) {
  evidence.failure = String(e.message || e).split('\n')[0]
  if (active && !active.isClosed())
    console.error(
      (
        await active
          .locator('body')
          .innerText()
          .catch(() => '')
      ).slice(-950),
    )
  throw e
} finally {
  await browser?.close()
  server.close()
  await writeFile('reports/clock.json', JSON.stringify(evidence, null, 2) + '\n')
}
