/**
 * npm run build && node tools/performance.mjs [dist]
 * node tools/performance.mjs [dist] --pan adds a map drag measurement to
 * a complete report from exactly the same assets and Chrome version.
 * --check-pan measures interaction only and leaves the report untouched.
 * Run from the repository root. Uses a new Chrome profile, a loopback-only
 * server and the production worker. No test clock, internal command or save
 * injection. All changes and recoveries use the visible player controls.
 */
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { cpus, platform, arch } from 'node:os'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const root = resolve(process.argv[2] || 'dist')
const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.css': 'text/css',
  '.json': 'application/json',
}
const edition = JSON.parse(await readFile(resolve(root, 'version.json'), 'utf8'))
const server = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path))
    if (!file.startsWith(root + sep) || !mime[extname(file)]) throw Error()
    const bytes = await readFile(file)
    res.writeHead(200, { 'content-type': mime[extname(file)] + '; charset=utf-8' })
    res.end(bytes)
  } catch {
    res.writeHead(404)
    res.end()
  }
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + server.address().port
const viewport = { width: 1600, height: 1000 }
const round = (n) => Math.round(n * 10) / 10
function summary(a) {
  const sorted = [...a].sort((x, y) => x - y)
  const percentile = (p) => round(sorted[Math.ceil(a.length * p) - 1] || 0)
  return { n: a.length, median: percentile(0.5), p95: percentile(0.95), max: percentile(1) }
}
const report = {
  measuredUTC: new Date().toISOString(),
  edition,
  host: { platform: platform(), arch: arch(), cpu: cpus()[0].model, logicalCpus: cpus().length, viewport },
  settings:
    'Production build, loopback HTTP, headless Chrome default renderer, normal UI, clean profile, standard dawn preset, 360 days/year, IndexedDB enabled.',
  timing:
    'All measurements in ms unless labeled. Nearest rank p95. Wall times include browser input and UI. rAF measures main-thread frame opportunity, not map redraws. Worker snapshots are counted separately.',
  targets: { rafFPSMin: 30, pauseP95MaxMs: 200, periodicMainThreadLongTasksPer10SecMaxExclusive: 1 },
  history: [],
  pause: [],
  cycles: [],
  pageErrorCount: 0,
  thresholds: {},
}
const completed = await readFile('reports/performance.json', 'utf8')
  .then((s) => JSON.parse(s).stage === 'complete')
  .catch(() => false)
const output = async (stage) => {
  report.stage = stage
  if (!completed || stage === 'complete')
    await writeFile('reports/performance.json', JSON.stringify(report, null, 2) + '\n')
  console.log(stage)
}
const elapsed = (t) => round(performance.now() - t)
let browser, page
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  report.host.chrome = browser.version()
  page = await browser.newPage({ viewport, locale: 'zh-CN', acceptDownloads: true })
  page.setDefaultTimeout(30000)
  page.on('pageerror', (e) => {
    report.pageErrorCount++
    console.warn(e.message)
  })
  // Passive instrumentation, reading only the existing game-to-UI messages.
  await page.addInitScript(() => {
    const info = (window.bench = { saves: 0, frames: 0, pending: 0, concurrent: 0, writes: [], began: [] })
    const WorkerClass = window.Worker
    window.Worker = class extends WorkerClass {
      constructor(...args) {
        super(...args)
        this.addEventListener('message', ({ data }) => {
          if (data.kind === 'SAVING') {
            info.concurrent = Math.max(info.concurrent, ++info.pending)
            info.began.push(performance.now())
          }
          if (data.kind === 'SAVE_OK') {
            info.saves++
            info.pending--
            info.writes.push(performance.now() - info.began.shift())
          }
          if (data.kind !== 'FRAME') return
          info.frames++
          const w = data.world
          const line = data.book.lines.find((l) => l.id === data.book.active)
          const latest = line.points.at(-1)
          info.config = w.config
          info.engine = data.book.engine
          info.rulesHash = data.book.rulesHash
          info.checkpoints = line.points
            .filter((p) => p.kind === 'checkpoint')
            .map((p) => ({ ...p.at, root: p.root }))
          info.current = {
            day: w.day,
            seed: w.config.seed,
            size: w.config.size,
            founders: w.config.founders,
            stateRoot: latest.at.day === w.day && latest.at.seq === w.seq ? latest.root : null,
            population: w.cities.reduce((n, c) => n + c.n, 0),
            inhabited: w.cities.filter((c) => c.n > 0).length,
            settlements: w.cities.length,
            groups: w.cities.reduce((n, c) => n + c.groups.length, 0),
            indexedDB: !data.temporary,
            readOnly: data.readOnly,
            history: data.history,
          }
        })
      }
    }
  })
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const dialog = (name) => page.getByRole('dialog', { name, exact: true })
  const current = () => page.evaluate(() => window.bench.current)
  const status = page.locator('.gameTop .status')
  const idle = () => page.locator('.working').waitFor({ state: 'hidden' })
  const expectDay = async (day, mode = '已暂停', timeout = 30000) => {
    await page.waitForFunction(
      ([d, mode]) => {
        const text = document.querySelector('.gameBottom .time small')?.textContent
        return text?.includes(mode) && text.includes('第 ' + d + ' 日')
      },
      [day, mode],
      { timeout },
    )
    await idle()
  }
  const saved = () => status.filter({ hasText: /^本机已保存$/ }).waitFor()
  const storage = () =>
    page.evaluate(async () => {
      const v = await navigator.storage.estimate()
      return { usageBytes: v.usage, indexedDBBytes: v.usageDetails?.indexedDB ?? null, quotaBytes: v.quota }
    })
  const start = performance.now()
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await button('自定义世界').click({ trial: true })
  report.firstClickableMs = elapsed(start)
  await button('自定义世界').click()
  await button('创世').click({ trial: true })
  const create = performance.now()
  await button('创世').click()
  await expectDay(0)
  await saved()
  await button('播放').click({ trial: true })
  report.creationMs = elapsed(create)
  report.initial = await current()
  report.genesis = await page.evaluate(() => ({
    config: window.bench.config,
    engine: window.bench.engine,
    rulesHash: window.bench.rulesHash,
  }))
  assert.equal(report.initial.indexedDB, true)
  assert.equal(report.initial.founders, 50)
  assert.match(report.initial.stateRoot, /^[a-f0-9]{64}$/)
  report.storageInitial = await storage()
  report.assets = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .map((r) => new URL(r.name).pathname)
      .filter((x) => x.endsWith('.js')),
  )
  const checkPan = process.argv.includes('--check-pan')
  const panOnly = process.argv.includes('--pan') || checkPan
  if (!panOnly) await output('created')
  else console.log('pan benchmark: created')
  const goal = 36000
  await button('到指定日').click()
  await dialog('到指定日').getByLabel('目标日').fill(String(goal))
  await page.evaluate(() => {
    const metrics = (window.metrics = {
      start: performance.now(),
      tasks: [],
      intervals: [],
      frames: window.bench.frames,
      saves: window.bench.saves,
      peak: 0,
    })
    metrics.observer = new PerformanceObserver((list) => {
      for (const t of list.getEntries()) metrics.tasks.push(t.duration)
    })
    metrics.observer.observe({ type: 'longtask' })
    let last = 0
    function frame(t) {
      if (last) metrics.intervals.push(t - last)
      if (performance.memory) metrics.peak = Math.max(metrics.peak, performance.memory.usedJSHeapSize)
      last = t
      metrics.ticket = requestAnimationFrame(frame)
    }
    metrics.ticket = requestAnimationFrame(frame)
  })
  await button('快进并暂停').click()
  await expectDay(goal, '已暂停', 480000)
  await saved()
  const data = await page.evaluate(() => {
    const m = window.metrics
    m.observer.disconnect()
    cancelAnimationFrame(m.ticket)
    return {
      ms: performance.now() - m.start,
      frames: window.bench.frames - m.frames,
      saves: window.bench.saves - m.saves,
      intervals: m.intervals,
      tasks: m.tasks,
      peak: m.peak,
    }
  })
  const seconds = data.ms / 1000
  if (checkPan) {
    await pan(page)
    assert.equal(report.pageErrorCount, 0)
  } else if (panOnly) {
    const prev = JSON.parse(await readFile('reports/performance.json', 'utf8'))
    assert.equal(prev.stage, 'complete')
    assert.deepEqual(prev.host, report.host)
    const observed = await page.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .map((r) => new URL(r.name).pathname)
        .filter((x) => x.endsWith('.js')),
    )
    // The map lazy-loads additional renderer chunks after creation.
    assert.ok(prev.assets.every((name) => observed.includes(name)))
    assert.deepEqual(prev.edition, edition)
    const next = await current()
    for (const [key, value] of Object.entries(prev.century.world)) assert.equal(next[key], value)
    assert.equal(report.pageErrorCount, 0)
    Object.assign(report, prev)
    console.log('pan benchmark: reached', goal)
    await pan(page)
    assert.equal(report.pageErrorCount, 0)
    await output('complete')
  } else {
    report.century = {
      world: await current(),
      storageEstimate: await storage(),
      elapsedMs: round(data.ms),
      daysPerSecond: round(goal / seconds),
      rAFfps: round(data.intervals.length / seconds),
      intervalMs: summary(data.intervals),
      workerFrames: data.frames,
      workerFramesPerSecond: round(data.frames / seconds),
      saveAcks: data.saves,
      checkpointHashes: await page.evaluate(() => window.bench.checkpoints),
      peakConcurrentWrites: await page.evaluate(() => window.bench.concurrent),
      checkpointWriteMs: summary(await page.evaluate(() => window.bench.writes)),
      longTasksMs: summary(data.tasks),
      longTasksPer10Seconds: round((data.tasks.length * 10) / seconds),
      sampledPageHeapBytes: data.peak || null,
      heapScope:
        'Chrome performance.memory, approximate page JS heap only, excludes native and GPU allocations.',
    }
    assert.ok(report.century.saveAcks >= 10)
    assert.equal(report.century.checkpointHashes.length, 10)
    assert.match(report.century.world.stateRoot, /^[a-f0-9]{64}$/)
    await output('century')
    console.log(report.century)
    const archive = dialog('存档与导入')
    await button('存档').click()
    const exportStart = performance.now()
    const [download] = await Promise.all([page.waitForEvent('download'), button('下载存档', archive).click()])
    report.century.fullBranchExportBytes = (await stat(await download.path())).size
    report.century.exportMs = elapsed(exportStart)
    await idle()
    await button('关闭', archive).click()
    await output('exported')
    await pan(page)
    await button('全图').click()
    await page.waitForTimeout(800)
    for (const day of [0, 1, 30, 365, 1200, 3599, 3600, 12045, 18000, 35999]) {
      await button('历史', page.locator('.gameTop nav')).click()
      const pane = dialog('回看历史')
      await pane.getByLabel('目标日').fill(String(day))
      const begin = performance.now()
      await button('回看此刻', pane).click()
      await expectDay(day, '回看中')
      const seekMs = elapsed(begin)
      const back = performance.now()
      await button('返回现在').click()
      await expectDay(goal)
      const returnMs = elapsed(back)
      assert.deepEqual(await current(), report.century.world)
      report.history.push({ day, seekMs, returnMs })
    }
    report.historyReadMs = summary(report.history.map((r) => r.seekMs))
    await output('history')
    await button('极速').click()
    for (let i = 0; i < 20; i++) {
      await button('播放').click()
      await page.waitForFunction(() =>
        document.querySelector('.gameBottom .time small')?.textContent.startsWith('推演中'),
      )
      await page.waitForTimeout(120 + (i % 12) * 23)
      await page.locator('.gameBottom .play').evaluate((el) => {
        el.addEventListener(
          'click',
          () => {
            const t = performance.now(),
              element = document.querySelector('.gameBottom .time small')
            const observer = new MutationObserver(() => {
              if (element.textContent.startsWith('已暂停')) {
                window.pauseAck = performance.now() - t
                observer.disconnect()
              }
            })
            window.pauseAck = null
            observer.observe(element, { characterData: true, childList: true, subtree: true })
          },
          { capture: true, once: true },
        )
      })
      const before = performance.now()
      await button('暂停').click()
      await page.waitForFunction(() => window.pauseAck != null)
      const wall = elapsed(before)
      await saved()
      report.pause.push({
        day: (await current()).day,
        clickToPausedUiMs: round(await page.evaluate(() => window.pauseAck)),
        driverToPausedUiMs: wall,
        driverToSavedMs: elapsed(before),
      })
    }
    report.pauseAckMs = summary(report.pause.map((r) => r.clickToPausedUiMs))
    report.pauseWallMs = summary(report.pause.map((r) => r.driverToPausedUiMs))
    report.pauseSaveWallMs = summary(report.pause.map((r) => r.driverToSavedMs))
    await output('pause')
    report.cyclesMethod =
      'Step one day, named save, close world using UI, refresh the browser, reopen from IndexedDB, check persisted state root, date, population, settlement and group counts and the named save. Read includes reload time.'
    const resume = page.getByRole('button', { name: /^继续/ })
    for (let i = 1; i <= 10; i++) {
      const day = (await current()).day + 1
      await button('+1 日').click()
      await expectDay(day)
      await saved()
      const expected = await current()
      assert.match(expected.stateRoot, /^[a-f0-9]{64}$/)
      const name = '百年存读 ' + i
      await button('存档').click()
      await archive.getByLabel('存档名称').fill(name)
      await archive.locator('summary').first().click()
      const write = performance.now()
      await button('命名保存', archive).click()
      await archive.getByText(name, { exact: true }).waitFor()
      await idle()
      const writeMs = elapsed(write)
      await button('关闭', archive).click()
      await button('菜单').click()
      await button('保存并返回首页').click()
      await resume.waitFor()
      await idle()
      const reload = performance.now()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await resume.waitFor()
      const open = performance.now()
      await resume.click()
      await expectDay(day)
      await saved()
      const readMs = elapsed(reload),
        openMs = elapsed(open)
      assert.deepEqual(await current(), expected)
      await button('存档').click()
      await archive.locator('summary').first().click()
      await archive.getByText(name, { exact: true }).waitFor()
      await button('关闭', archive).click()
      report.cycles.push({ day, stateRoot: expected.stateRoot, writeMs, readMs, openMs })
      await output('cycle ' + i)
    }
    report.writeMs = summary(report.cycles.map((r) => r.writeMs))
    report.readIncludingReloadMs = summary(report.cycles.map((r) => r.readMs))
    report.openMs = summary(report.cycles.map((r) => r.openMs))
    report.storageAfter = await storage()
    const expected = await current()
    const refresh = performance.now()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await resume.click()
    await expectDay(expected.day)
    const loaded = await current()
    report.immediateReload = {
      ms: elapsed(refresh),
      status: await status.innerText(),
      day: loaded.day,
      readOnly: loaded.readOnly,
    }
    assert.deepEqual({ ...loaded, readOnly: expected.readOnly }, expected)
    report.thresholds = {
      animationOpportunity: report.century.rAFfps >= 30,
      pause: report.pauseAckMs.p95 <= 200,
      mainThreadLongTasks: report.century.longTasksPer10Seconds < 1,
    }
    report.thresholds.mapPan = report.mapPan.fps >= 30
    assert.equal(report.pageErrorCount, 0)
    await output('complete')
    console.log(report.thresholds, report.immediateReload, report.pauseAckMs)
  }
} catch (e) {
  if (page)
    console.error(
      await page
        .locator('body')
        .innerText({ timeout: 1500 })
        .then((s) => s.slice(-900))
        .catch(() => 'No UI'),
    )
  throw e
} finally {
  await browser?.close()
  server.close()
}

async function pan(page) {
  // Observe draw submissions from the visible map, without forcing a redraw.
  // Unique animation timestamps prevent overcounting a multi-draw scene.
  const map = page.locator('.game .atlas-viewport')
  await map.waitFor()
  await page.getByRole('button', { name: '放大地图', exact: true }).click()
  await page.getByRole('button', { name: '放大地图', exact: true }).click()
  await page.waitForTimeout(800)
  const rect = await map.boundingBox()
  const setup = await map.evaluate((el) => {
    const probe = (window.mapProbe = {
      points: [],
      api: '',
      moves: 0,
      last: null,
      canvasDraws: 0,
      cssMoves: 0,
    })
    const canvas = el.querySelector('canvas:not([hidden])')
    const gl = canvas.getContext('webgl2')
    probe.api = gl ? 'WebGL2' : 'Canvas2D'
    const ctx = gl || canvas.getContext('2d')
    function record(source) {
      if (!probe.armed) return
      const t = document.timeline.currentTime
      if (probe.last === t) return
      probe.last = t
      probe[source]++
      probe.points.push(performance.now())
    }
    // Cached panning can move an already rendered canvas via a compositor
    // transform. Count unique visual updates across both rendering paths.
    const position = () =>
      Array.from(el.querySelectorAll('canvas:not([hidden])'), (c) => {
        const box = c.getBoundingClientRect()
        return [box.x, box.y, box.width, box.height].join(',')
      }).join('/')
    let last = position()
    function sample() {
      const next = position()
      if (next !== last) {
        record('cssMoves')
        last = next
      }
      if (!probe.stopped) requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
    const wrap = (method) => {
      const fn = ctx[method]
      if (!fn) return
      ctx[method] = function (...args) {
        const res = fn.apply(this, args)
        record('canvasDraws')
        return res
      }
    }
    if (gl)
      for (const method of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced'])
        wrap(method)
    else wrap('drawImage')
    el.addEventListener('pointermove', (e) => {
      if (e.buttons === 1) probe.moves++
    })
    return { day: window.bench.current.day, renderer: probe.api, canvas: [canvas.width, canvas.height] }
  })
  const x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2
  console.log('pan benchmark: renderer', setup)
  await page.mouse.move(x - 200, y)
  await page.mouse.down()
  await page.evaluate(() => {
    window.mapProbe.armed = true
  })
  const begin = performance.now()
  let n = 0
  do {
    await page.mouse.move(x + (n % 2 ? -200 : 200), y + (n % 2 ? -50 : 50), { steps: 15 })
    n++
  } while (n < 12 && performance.now() - begin < 3000)
  const released = performance.now()
  await page.mouse.up()
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
  const releaseMs = elapsed(released)
  const { points, moves, cssMoves, canvasDraws } = await page.evaluate(() => {
    window.mapProbe.stopped = true
    window.mapProbe.armed = false
    return window.mapProbe
  })
  assert.ok(points.length > 2, 'No visible map redraws detected during drag')
  const intervals = points.slice(1).map((t, i) => t - points[i])
  const span = points.at(-1) - points[0]
  report.mapPan = {
    measuredUTC: new Date().toISOString(),
    ...setup,
    moves,
    visualUpdates: points.length,
    cssMoves,
    canvasDraws,
    releaseMs,
    durationMs: round(span),
    fps: round((intervals.length * 1000) / span),
    intervalMs: summary(intervals),
    method:
      'Paused map, zoom in twice, 15 pointer steps per pass, up to 12 passes or three seconds. Visible map draws and CSS movement counted at most once per animation timestamp. Includes automation overhead, excludes monitor presentation. Release spans mouse up through two animation frames.',
  }
  report.thresholds.mapPan = report.mapPan.fps >= 30
  console.log(report.mapPan)
}
