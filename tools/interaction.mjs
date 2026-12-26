// Run after a production build. This uses only visible controls and the files the game exports.
// node tools/interaction.mjs [directory containing index.html]
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises'
import { extname, resolve, relative, isAbsolute } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const root = resolve(process.argv[2] || 'dist')
const evidence = resolve('reports', 'interaction')
await mkdir(evidence, { recursive: true })
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const edition = JSON.parse(await readFile(resolve(root, 'version.json'), 'utf8'))
const log = {
  edition,
  html: sha(await readFile(resolve(root, 'index.html'))),
  at: new Date(),
  platform: process.platform,
  viewport: { width: 1600, height: 1000 },
  steps: [],
  errors: [],
  ok: false,
}
function note(step, data = {}) {
  console.log(step, JSON.stringify(data))
  log.steps.push({ step, ...data })
}
const mime = {
  '.html': 'text/html;charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost/')
  try {
    const filename = resolve(
      root,
      '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname),
    )
    const path = relative(root, filename)
    if (path.startsWith('..') || isAbsolute(path)) throw Error('invalid path')
    const data = await readFile(filename)
    res.writeHead(200, {
      'Content-Type': mime[extname(path)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    })
    res.end(data)
  } catch {
    res.writeHead(404)
    res.end('Not found')
  }
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + server.address().port + '/'

// Independently read the documented file envelope, verify all block digests, and compare
// snapshot roots, events and annual observations separately across sessions.
function unpack(bytes) {
  assert.equal(bytes.subarray(0, 8).toString('hex'), '43495653494d0100')
  let offset = 44 + bytes.readUInt32LE(8)
  const data = bytes.subarray(44, offset)
  assert.equal(sha(data), bytes.subarray(12, 44).toString('hex'))
  const manifest = JSON.parse(data),
    blocks = new Map()
  for (const b of manifest.blocks) {
    const packed = bytes.subarray(offset, offset + b.packedBytes)
    offset += b.packedBytes
    const raw = b.codec === 'gzip' ? gunzipSync(packed) : packed
    assert.equal(raw.length, b.rawBytes)
    assert.equal(sha(raw), b.sha256)
    blocks.set(b.id, raw)
  }
  assert.equal(offset, bytes.length)
  const book = JSON.parse(blocks.get(manifest.indexBlock))
  const line = book.lines.find((l) => l.id === book.active)
  const { snap } = line.points.at(-1)
  assert.deepEqual(snap.cursor, line.head)
  const select = (prefix) => snap.blocks.filter((b) => b.id.startsWith(prefix))
  const read = (prefix) => Buffer.concat(select(prefix).map((b) => blocks.get(b.sha256)))
  const rows = (table) =>
    [...new Set(select(table + '/').map((b) => b.id.split('#')[0]))].flatMap((id) =>
      JSON.parse(read(id + '#')),
    )
  const { engine, rulesHash } = manifest
  const ordered = {
    blocks: snap.blocks.filter((b) => !b.id.startsWith('events/') && !b.id.startsWith('years/')),
    cursor: snap.cursor,
    engine,
    rulesHash,
  }
  assert.equal(sha(JSON.stringify(ordered)), snap.root)
  const proof = {
    head: line.head,
    root: snap.root,
    events: sha(read('events/')),
    years: sha(read('years/')),
    commands: line.log.length,
  }
  return {
    proof,
    book,
    line,
    root: snap.root,
    rows,
    base: JSON.parse(read('base#')),
    scope: manifest.scope,
  }
}

let browser, latest
const btn = (p, name) => p.getByRole('button', { name, exact: typeof name === 'string' })
const click = (p, name) => btn(p, name).click()
async function context() {
  const ctx = await browser.newContext({
    locale: 'zh-CN',
    viewport: log.viewport,
    acceptDownloads: true,
  })
  const p = await ctx.newPage()
  latest = p
  p.setDefaultTimeout(12000)
  p.on('pageerror', (e) => log.errors.push('pageerror ' + e.message))
  p.on('console', (e) => {
    if (e.type() === 'error') log.errors.push('console ' + e.text())
  })
  p.on('response', (r) => {
    if (r.status() >= 400) log.errors.push('HTTP ' + r.status() + ' ' + new URL(r.url()).pathname)
  })
  p.on('requestfailed', (r) =>
    log.errors.push('failed ' + new URL(r.url()).pathname + ' ' + r.failure()?.errorText),
  )
  return p
}
async function screen(p, name) {
  await p.screenshot({
    path: resolve(evidence, name + '.png'),
    animations: 'disabled',
  })
}
async function download(p, name, ext) {
  const [d] = await Promise.all([p.waitForEvent('download'), click(p, name)])
  assert.equal(extname(d.suggestedFilename()), ext)
  const data = await readFile(await d.path())
  await d.delete()
  return data
}
async function exported(p, scope = 'branch') {
  await click(p, '存档')
  await p.getByLabel('导出范围').selectOption(scope)
  const bytes = await download(p, '下载存档', '.civsim')
  await click(p.getByRole('dialog'), '关闭')
  const result = unpack(bytes)
  assert.equal(result.scope, scope)
  return { ...result, bytes }
}
async function ready(p, d, seq = 0, past = false) {
  const pattern = new RegExp(
    (past ? '回看中' : '已暂停') + '\\s*第 ' + d + ' 日' + (seq ? ' · 修改 ' + seq : '(?! · 修改)'),
  )
  await p.locator('.gameBottom .time').filter({ hasText: pattern }).waitFor({ timeout: 45000 })
  await p.locator('.working').waitFor({ state: 'hidden' })
}
async function seek(p, d, seq = 0) {
  await click(p, '历史')
  await p.getByLabel('目标日').fill(String(d))
  const cursor = p.getByLabel('当日游标')
  if (seq || (await cursor.count())) await cursor.selectOption(String(seq))
  await click(p, '回看此刻')
  await ready(p, d, seq, true)
}
async function jump(p, d) {
  await click(p, '到指定日')
  await p.getByLabel('目标日').fill(String(d))
  await click(p, '快进并暂停')
  await ready(p, d)
}
async function switchTo(p, name, day) {
  await click(p, '时间线')
  const line = p.getByRole('dialog').locator('.item').filter({ hasText: name })
  await click(line, '切换')
  await ready(p, day)
  await p.locator('.worldName').filter({ hasText: name }).waitFor()
}
async function preview(p) {
  await click(p, '干预')
  const editor = p.locator('.editor')
  assert.match(await editor.innerText(), /青汊/)
  await editor.getByLabel('干预类型').selectOption('weather')
  await editor.getByLabel(/上游少雨/).check()
  await editor.getByLabel('降水倍数').fill('0.25')
  await editor.getByLabel('持续日数').fill('720')
  await click(editor, '预览变化')
  await btn(editor, '确认提交').waitFor()
  assert.match(await editor.innerText(), /影响 [1-9]\d* 个区域，持续 720 日/)
  assert.match(await editor.innerText(), /0\.25/)
}
async function weatherExperiment(p, start) {
  await click(p, '对照实验')
  const dialog = p.getByRole('dialog')
  await dialog.getByLabel('推演天数').fill('721')
  await click(dialog, '开始实验')
  await dialog.getByText('2 局已完成', { exact: true }).waitFor({ timeout: 60000 })
  assert.match(await dialog.innerText(), /第 360 至 1081 日/)
  await dialog.getByLabel('观察指标').selectOption('localMoves')
  await screen(p, 'a3-experiment')
  const output = JSON.parse(await download(p, '实验记录 JSON', '.json'))
  const [ref, test] = output.rows
  assert.equal(output.params.kind, 0)
  assert.equal(output.params.target, 1)
  assert.equal(test.changes[0].rainFactor, 0.25)
  assert.equal(test.changes[0].days, 720)
  const dates = Array.from({ length: 25 }, (_, i) => 360 + i * 30).concat(1081)
  for (const row of output.rows) {
    assert(!row.error)
    assert.equal(row.initial, start.root)
    assert.deepEqual(
      row.curve.map((v) => v.day),
      dates,
    )
    assert(row.curve.every((v) => Number.isFinite(v.localStock) && Number.isFinite(v.localMoves)))
  }
  const delta = test.last.localMoves - ref.last.localMoves
  if (delta === 0)
    assert.match(
      await dialog.locator('.ex-table').first().locator('td.gold').last().innerText(),
      /^[+-]?0(?:\.0+)?$/,
    )
  note('A3 配对实验', {
    dates,
    base: ref.root,
    variant: test.root,
    localMovesDelta: delta,
    localStockDelta: test.last.localStock - ref.last.localStock,
  })
  await click(dialog, '返回地图')
  return { ref, test }
}

async function check() {
  const p = await context()
  await p.goto(url)
  await click(p, /开始观察.*河湾初火/)
  await ready(p, 0)
  const genesis = await exported(p)
  const initial = genesis.rows('cities'),
    population = initial.reduce((n, c) => n + c.n, 0)
  assert.equal(initial.length, 6)
  assert.equal(population, 4800)
  assert.equal(initial[0].n, 800)
  assert.equal(genesis.rows('polities').filter((q) => q.kind === 'state').length, 0)
  assert.match(await p.locator('aside').innerText(), /青汊/)
  assert.match(await p.locator('aside').innerText(), /800 人/)
  note('A1 河湾开局', {
    ...genesis.proof,
    seed: genesis.base.seed,
    population,
    settlements: initial.length,
    rulesHash: genesis.book.rulesHash,
  })
  await click(p, '+1 日')
  await ready(p, 1)
  await click(p, '30')
  await click(p, '暂停条件')
  await click(p.getByRole('dialog'), '到指定日')
  await p.getByLabel('目标日').fill('30')
  await click(p, '添加条件')
  await click(p, '保存条件')
  await click(p, '播放')
  await ready(p, 30)
  await p.locator('aside').getByText('上次月结').waitFor()
  const foodText = await p.locator('aside').innerText()
  for (const s of ['消费', '损耗', '可用口粮']) assert(foodText.includes(s))
  await screen(p, 'a1-month')
  await click(p, '存档')
  await p.getByLabel('存档名称').fill('春汛')
  await click(p, '命名保存')
  await p.getByText('查看恢复点与命名存档').click()
  await btn(p, /春汛/).waitFor()
  await click(p.getByRole('dialog'), '关闭')
  const month = await exported(p)
  const first = month.rows('cities')[0]
  assert(first.stock.food > 0 && first.ledger.food.consumed > 0 && first.ledger.food.loss > 0)
  assert(month.line.points.some((t) => t.name === '春汛' && t.at.day === 30))
  note('A1–2 月账及春汛', {
    ...month.proof,
    food: first.stock.food,
    consumed: first.ledger.food.consumed,
    loss: first.ledger.food.loss,
  })

  await click(p, /快进至建国/)
  await btn(p, /首个国家 ·/).waitFor({ timeout: 45000 })
  const main = await exported(p)
  const firstState = main.rows('events').find((e) => e.type === 'state')
  assert(firstState && firstState.day <= 1800 && firstState.day >= 390)
  assert.equal(firstState.day, main.proof.head.day)
  await click(p, /首个国家 ·/)
  await click(p, /查看政体 ·/)
  const country = await p.locator('aside h2').innerText()
  await p.locator('aside .kv').filter({ hasText: '现任领袖' }).getByRole('button').click()
  await p.getByText('生平纪事').waitFor()
  const leader = await p.locator('aside h2').innerText()
  await screen(p, 'a2-person')
  await seek(p, 30)
  assert.deepEqual((await exported(p)).proof, month.proof)
  await click(p, '+1 日')
  await ready(p, 31, 0, true)
  await click(p, '返回现在')
  await ready(p, firstState.day)
  assert.deepEqual((await exported(p)).proof, main.proof)
  note('A2 建国、人物、回看第 30 和 31 日再返回', {
    ...main.proof,
    country,
    leader,
  })
  await seek(p, 390)
  const normal = (await exported(p)).rows('regions')
  await seek(p, 360)
  const before = await exported(p)
  await click(p, '建立分支')
  await ready(p, 360)
  await p.locator('.worldName').filter({ hasText: '第 360 日分支' }).waitFor()
  assert.deepEqual((await exported(p)).proof, before.proof)
  // Explicitly locate 青汊 even if the founding event selected a different polity.
  await p.locator('button[title="搜索"]').click()
  await p.getByRole('searchbox').fill('青汊')
  await p
    .getByRole('dialog')
    .locator('button.item')
    .filter({ hasText: /青汊.*人/ })
    .first()
    .click()
  await preview(p)
  await screen(p, 'a3-preview')
  await click(p, '取消预览')
  await click(p, '取消干预')
  assert.deepEqual((await exported(p)).proof, before.proof)
  note('A3 取消预览无写入', before.proof)
  const { test } = await weatherExperiment(p, before)
  assert.deepEqual((await exported(p)).proof, before.proof)
  await preview(p)
  await click(p, '确认提交')
  await ready(p, 360, 1)
  const committed = await exported(p)
  assert.equal(committed.proof.commands, 1)
  assert.notEqual(committed.root, before.root)
  const effect = committed.base.effects.find((x) => x.op === 'weather')
  assert.deepEqual(effect.regionIds, test.changes[0].regionIds)
  assert.equal(effect.from, 361)
  assert.equal(effect.until, 1080)
  assert.equal(effect.rainFactor, 0.25)
  await jump(p, 390)
  const sample = (await exported(p)).rows('regions')
  const wet = effect.regionIds.reduce((total, id) => total + normal[id - 1].rain, 0)
  const dry = effect.regionIds.reduce((total, id) => total + sample[id - 1].rain, 0)
  assert(dry < wet)
  assert(effect.regionIds.every((id) => sample[id - 1].rainFactor === 0.25))
  note('A3 提交、核对第 390 日上游区域雨量', {
    ...committed.proof,
    regions: effect.regionIds.length,
    sumRainControl: wet,
    sumRainVariant: dry,
    from: effect.from,
    until: effect.until,
  })
  await jump(p, 1080)
  const last = await exported(p)
  assert(last.base.effects.some((e) => e.op === 'weather'))
  await click(p, '+1 日')
  await ready(p, 1081)
  const branch = await exported(p),
    expired = branch.rows('regions')
  assert(!branch.base.effects.some((e) => e.op === 'weather'))
  assert(effect.regionIds.every((id) => expired[id - 1].rainFactor === 1))
  assert.equal(branch.root, test.root, '实验与可玩分支期末状态摘要不同')
  assert.equal(branch.line.earliest.day, 0)
  assert.equal(branch.book.lines.length, 1)
  assert.equal(branch.proof.commands, 1)
  note('A3–4 第 1081 日干预到期，实验与新线一致', {
    ...branch.proof,
    bytes: branch.bytes.length,
  })
  await seek(p, 360, 0)
  assert.deepEqual((await exported(p)).proof, before.proof)
  await seek(p, 360, 1)
  assert.deepEqual((await exported(p)).proof, committed.proof)
  await click(p, '返回现在')
  await ready(p, 1081)
  await switchTo(p, '主线', firstState.day)
  assert.deepEqual((await exported(p)).proof, main.proof)
  await switchTo(p, '第 360 日分支', 1081)
  await p.reload()
  await click(p, /继续.*河湾初火/)
  await ready(p, 1081)
  assert.match(await p.locator('.worldName').innerText(), /第 360 日分支/)
  assert.deepEqual((await exported(p)).proof, branch.proof)
  note('A4 原线、同日两个游标和刷新恢复均一致')
  const q = await context()
  await q.goto(url)
  await btn(q, /开始观察/).waitFor()
  await click(q, '读取 / 导入')
  await q.getByText(/尚无存档/).waitFor()
  await q.locator('input[type=file]').setInputFiles({
    name: '青汊.civsim',
    mimeType: 'application/octet-stream',
    buffer: branch.bytes,
  })
  await btn(q, /另存为新世界/).waitFor()
  await screen(q, 'a4-import')
  await click(q, /另存为新世界/)
  await ready(q, 1081)
  const restored = await exported(q)
  assert.deepEqual(restored.proof, branch.proof)
  assert.notEqual(restored.book.id, branch.book.id)
  await seek(q, 360, 0)
  assert.deepEqual((await exported(q)).proof, before.proof)
  await seek(q, 360, 1)
  assert.deepEqual((await exported(q)).proof, committed.proof)
  await click(q, '返回现在')
  await ready(q, 1081)
  await jump(q, 1441)
  const continued = await exported(q)
  latest = p
  await jump(p, 1441)
  const original = await exported(p)
  assert.deepEqual(continued.proof, original.proof)
  note('A4 新环境导入，各自再运行 360 日，世界、事件与年鉴相同', original.proof)
  await click(p, '分享')
  const link = await p.getByLabel('创世链接').inputValue()
  assert(link.startsWith(url + '#g='))
  await click(p.getByRole('dialog'), '关闭')
  const t = await context()
  await t.goto(link)
  await t.getByText('创造世界', { exact: true }).waitFor()
  await t
    .locator('.previewStamp')
    .filter({ hasText: /6 个聚落/ })
    .waitFor()
  await screen(t, 'a5-link-preview')
  await click(t, '创世')
  await ready(t, 0)
  const copy = await exported(t)
  assert.deepEqual(copy.proof, genesis.proof)
  assert.notEqual(copy.book.id, genesis.book.id)
  assert.equal(copy.book.lines.length, 1)
  latest = p
  await switchTo(p, '主线', firstState.day)
  assert.deepEqual((await exported(p)).proof, main.proof)
  await switchTo(p, '第 360 日分支', 1441)
  assert.deepEqual((await exported(p)).proof, original.proof)
  note('A5 创世链接仅复现起点，原环境双线可继续', copy.proof)
  assert.deepEqual(log.errors, [])
}

try {
  browser = await chromium.launch({
    headless: true,
    ...(process.platform === 'win32' ? { channel: 'chrome' } : {}),
  })
  log.browser = browser.version()
  await check()
  await rm(resolve(evidence, 'failure.png'), { force: true })
  log.ok = true
} catch (err) {
  if (latest && !latest.isClosed()) {
    await screen(latest, 'failure').catch(() => {})
    console.error(
      (
        await latest
          .locator('body')
          .innerText()
          .catch(() => '')
      ).slice(-1200),
    )
  }
  log.failure = String(err.message || err).split('\n')[0]
  throw err
} finally {
  await browser?.close()
  server.close()
  await writeFile(resolve(evidence, 'result.json'), JSON.stringify(log, null, 2) + '\n')
}
