import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { preview, build } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'
const live = process.argv.includes('live'),
  raw = process.env.LIVE_URL
if (live) assert(raw && /^https:\/\//.test(raw), 'LIVE_URL missing')
const b = await chromium.launch(
  process.platform === 'win32' ? { channel: 'chrome', headless: true } : { headless: true },
)
mkdirSync('reports', { recursive: true })
const mode = live ? 'live' : 'pages'
const log = []
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
async function test(url, tag) {
  const settings = { viewport: { width: 1280, height: 720 }, locale: 'zh-CN' }
  const errors = [],
    ctx = await b.newContext(settings)
  const page = await ctx.newPage()
  if (live) ctx.setDefaultNavigationTimeout(120000)
  page.setDefaultTimeout(live ? 120000 : 30000)
  const assets = new Map()
  const watch = (p) => {
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().slice(0, 180))
    })
    p.on('response', (r) => {
      if (r.status() >= 400) errors.push([r.status(), new URL(r.url()).pathname])
      const key = new URL(r.url()).pathname
      assets.set(key, { status: r.status(), mime: r.headers()['content-type'] })
      if (live) console.log('HTTP', r.status(), key)
    })
    p.on('requestfailed', (r) => console.warn('Network', new URL(r.url()).pathname, r.failure()?.errorText))
  }
  watch(page)
  let version
  for (const ms of live ? [0, 5000, 10000, 20000, 40000, 60000] : [0]) {
    await pause(ms)
    const r = await ctx.request.get(new URL('version.json?v=' + Date.now(), url).href, { timeout: 30000 })
    if (r.ok()) {
      version = await r.json()
      if (!process.env.GITHUB_SHA || version.build === process.env.GITHUB_SHA) break
    }
  }
  assert(version)
  if (process.env.GITHUB_SHA) assert.equal(version.build, process.env.GITHUB_SHA)
  const button = (p, name) => p.getByRole('button', { name, exact: true })
  const click = async (name) => button(page, name).click()
  const expectDay = async (n) =>
    page
      .locator('.time small')
      .filter({ hasText: '第 ' + n + ' 日' })
      .waitFor()
  const now = Date.now()
  assert((await page.goto(url, { waitUntil: 'domcontentloaded', timeout: live ? 120000 : 30000 })).ok())
  await page.locator('.scene canvas').first().waitFor()
  await page.waitForTimeout(650)
  await page.screenshot({ path: 'reports/' + tag + '-start.png' })
  await click('开始观察 · 河湾初火')
  await expectDay(0)
  const first = Date.now() - now
  assert((await page.locator('aside').innerText()).includes('800 人'))
  await click('世界总览')
  assert.match(await page.locator('aside').innerText(), /4,800/)
  await click('搜索')
  await page.locator('dialog input[type=search]').fill('青汊营地')
  await page.locator('dialog .item').first().click()
  await click('+1 日')
  await expectDay(1)
  await click('暂停条件')
  await click('保存条件')
  await click('播放')
  await expectDay(30)
  await page.locator('.time small').filter({ hasText: '已暂停' }).waitFor()
  assert.match(await page.locator('aside').innerText(), /3,964\.8/)
  assert.match(await page.locator('aside').innerText(), /35\.2/)
  await page.screenshot({ path: 'reports/' + tag + '-month.png' })
  await click('存档')
  await page.getByLabel('存档名称').fill('春汛')
  await click('命名保存')
  await page.getByText('春汛', { exact: true }).first().waitFor({ state: 'attached' })
  await click('关闭')
  await click('快进至建国或第 5 年')
  await expectDay(720)
  await click('首个国家 · 青汊国')
  await page.getByText('发生了什么', { exact: true }).waitFor()
  await click('历史')
  await page.getByLabel('目标日', { exact: true }).fill('30')
  await click('回看此刻')
  await page.locator('.historyBar').waitFor()
  await expectDay(30)
  await click('+1 日')
  await expectDay(31)
  await click('返回现在')
  await expectDay(720)
  await click('分享')
  const origin = await page.getByLabel('创世链接', { exact: true }).inputValue()
  assert(origin.startsWith(url + '#g='))
  await click('关闭')
  await page.waitForLoadState('networkidle')
  if (!live) await ctx.setOffline(true)
  await click('+1 日')
  await expectDay(721)
  await click('存档')
  const downloaded = page.waitForEvent('download')
  await click('下载存档')
  const file = await downloaded
  assert.equal(await file.failure(), null)
  await click('关闭')
  await ctx.setOffline(false)
  await page.reload()
  await page.getByRole('button', { name: /继续 · 河湾初火/ }).click()
  await expectDay(721)
  await click('+1 日')
  await expectDay(722)
  const other = await b.newContext({ ...settings, locale: 'en-US' }),
    guest = await other.newPage()
  watch(guest)
  if (live) guest.setDefaultTimeout(120000)
  await guest.goto(origin)
  await button(guest, '创世').click()
  await guest.locator('.time small').filter({ hasText: '第 0 日' }).waitFor()
  await button(guest, '+1 日').click()
  await guest.locator('.time small').filter({ hasText: '第 1 日' }).waitFor()
  await expectDay(722)
  await page.screenshot({ path: 'reports/' + tag + '-reload.png' })
  const result = {
    tag,
    url,
    version,
    firstMs: first,
    browser: b.version(),
    workers: page.workers().length,
    assets: Object.fromEntries(assets),
    finalDay: 722,
    guestDay: 1,
    errors,
  }
  console.log(result)
  log.push(result)
  assert(result.workers)
  assert.deepEqual(errors, [])
  await other.close()
  await ctx.close()
}
async function runAt(base, outDir, tag) {
  const server = await preview({
    base,
    build: { outDir },
    preview: { port: 0, host: '127.0.0.1', open: false },
  })
  try {
    await test(server.resolvedUrls.local[0], tag)
  } finally {
    await server.close()
  }
}
try {
  if (live) await test(raw.endsWith('/') ? raw : raw + '/', 'live')
  else {
    const base = process.env.VITE_BASE_PATH || '/'
    await runAt(base, 'dist', base === '/' ? 'root' : 'sub')
    if (!process.env.VITE_BASE_PATH) {
      const sub = '/genesis-test/',
        outDir = 'reports/staging'
      await build({ base: sub, build: { outDir }, logLevel: 'warn' })
      await runAt(sub, outDir, 'sub')
    }
  }
} finally {
  writeFileSync('reports/' + mode + '.json', JSON.stringify(log, null, 2))
  await b.close()
}
