// Real production-site UI only. Run after a Vite production build.
import { preview } from 'vite'
import { chromium } from 'playwright'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { strict as assert } from 'node:assert'

const dir = 'reports/layout'
await mkdir(dir, { recursive: true })
const html = await readFile((process.env.LAYOUT_DIR || 'dist') + '/index.html', 'utf8')
const base = process.env.LAYOUT_BASE || html.match(/src="([^"]*\/)assets\/index-[\w-]+\.js"/)?.[1] || '/'
const serve = await preview({
  base,
  build: { outDir: process.env.LAYOUT_DIR || 'dist' },
  preview: { host: '127.0.0.1', port: 5589, open: false },
})
const url = serve.resolvedUrls.local[0]
const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || (process.platform === 'win32' ? 'chrome' : undefined),
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
})
const report = {
  browser: browser.version(),
  version: await (await fetch(new URL('version.json', url))).json(),
  scenes: [],
  keyboard: [],
  errors: [],
}
const button = (scope, name) => scope.getByRole('button', { name, exact: typeof name === 'string' })
const dlg = (p) => p.getByRole('dialog').last()
const sizes = [
  [1600, 1000],
  [1280, 720],
  [390, 844],
]
const press = async (p, name) => button(p, name).click()
const tap = async (p, name) => button(p, name).tap()
async function open(width, height, touch = false) {
  const p = await browser.newPage({
    viewport: { width, height },
    locale: touch ? 'en-US' : 'zh-CN',
    hasTouch: touch,
    reducedMotion: touch ? 'reduce' : 'no-preference',
  })
  p.setDefaultTimeout(10000)
  p.on('pageerror', (e) => report.errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') report.errors.push(m.text())
  })
  await p.goto(url)
  await p.locator('.scene canvas').waitFor()
  return p
}
async function record(p, key) {
  await p.waitForTimeout(180)
  const data = await p.evaluate(() => {
    const root = document.querySelector('dialog[open]:last-of-type') || document.querySelector('main')
    const checks = []
    for (const el of root.querySelectorAll(
      '.gameTop,.gameBottom,.side,.lesson,.historyBar,.contents>footer,.homeContent,.dialogBody,.design,.atlas-stamp,.mapTools,button.play,button[aria-label="菜单"]',
    )) {
      const r = el.getBoundingClientRect()
      if (!(r.width && r.height)) continue
      const bad =
        r.x < -0.5 ||
        r.right > innerWidth + 0.5 ||
        (!el.closest('.dialogBody') && (r.y < -0.5 || r.bottom > innerHeight + 0.5)) ||
        el.clientWidth + 2 < el.scrollWidth
      if (bad)
        checks.push([
          el.className,
          Math.round(r.x),
          Math.round(r.y),
          Math.round(r.right),
          Math.round(r.bottom),
          el.clientWidth,
          el.scrollWidth,
        ])
    }
    return {
      width: innerWidth,
      height: innerHeight,
      font: getComputedStyle(document.documentElement).fontSize,
      heading: root.querySelector('header h2,h1')?.innerText || '',
      checks,
    }
  })
  const name = key + '-' + data.width
  report.scenes.push({ name, ...data })
  if (data.checks.length) console.log('layout', name, JSON.stringify(data.checks))
  await p.screenshot({ path: dir + '/' + name + '.png' })
}
async function matrix(p, key) {
  console.log('U03', key)
  const original = p.viewportSize()
  for (const [width, height] of sizes) {
    await p.setViewportSize({ width, height })
    await record(p, key)
  }
  await p.setViewportSize(original)
}
async function tabTo(p, locator, key, enter = true) {
  await locator.waitFor()
  for (let i = 0; i <= 110; i++) {
    if (await locator.evaluate((el) => el === document.activeElement)) {
      if (enter) await p.keyboard.press('Enter')
      report.keyboard.push([key, i])
      return
    }
    await p.keyboard.press('Tab')
  }
  throw Error('未能通过 Tab 到达 ' + key)
}
async function keyboard() {
  const p = await open(1280, 720)
  await tabTo(p, button(p, '选择剧场'), '选择剧场')
  await tabTo(p, button(dlg(p), /河湾初火/), '河湾初火')
  await p.locator('.game').waitFor()
  await p.keyboard.press('.')
  await p
    .locator('.time')
    .getByText(/第 1 日/)
    .waitFor()
  await tabTo(p, button(p.locator('.tabs'), '经济'), '聚落经济')
  await record(p, 'keyboard-city')
  await tabTo(p, button(p, '存档'), '存档')
  await tabTo(p, p.getByLabel('存档名称'), '存档名称', false)
  await p.keyboard.insertText('春汛 · 键盘')
  await p.keyboard.press('Enter')
  await p.getByText('存档已写入', { exact: true }).waitFor()
  await p.keyboard.press('Escape')
  await tabTo(p, button(p, '菜单'), '菜单')
  await tabTo(p, button(p, '保存并返回首页'), '保存并返回首页')
  await button(p, /继续 ·/).waitFor()
  await record(p, 'keyboard-resume')
  await p.close()
}
async function touch() {
  const p = await open(390, 844, true)
  await matrix(p, 'home')
  await tap(p, '自定义世界')
  await p.locator('.creator canvas').waitFor()
  await matrix(p, 'custom')
  await tap(p, '返回首页')
  await tap(p, '选择剧场')
  await matrix(p, 'theatre')
  await tap(dlg(p), /海峡两岸/)
  await p.locator('.game .atlas-viewport canvas').first().waitFor()
  await p.locator('.working').waitFor({ state: 'hidden' })
  await matrix(p, 'start')
  await tap(p, '政治版图')
  await matrix(p, 'layers')
  await tap(dlg(p), '贸易')
  await matrix(p, 'trade')
  const zoom = await p.locator('.atlas-viewport').boundingBox()
  const t = await p.context().newCDPSession(p)
  const gesture = (type, d) =>
    t.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: d
        ? [
            { id: 0, x: 195 - d, y: zoom.y + zoom.height / 2 },
            { id: 1, x: 195 + d, y: zoom.y + zoom.height / 2 },
          ]
        : [],
    })
  await gesture('touchStart', 64)
  await gesture('touchMove', 84)
  await gesture('touchEnd', 0)
  await p.waitForTimeout(300)
  await tap(p, '从岬湾港追踪口粮贸易')
  await button(p.locator('.tabs'), '贸易').waitFor()
  await tap(p, '展开或收起')
  await matrix(p, 'port')
  await tap(p, '更多时间控制')
  await tap(dlg(p), '到指定日')
  await p.getByLabel('目标日').fill('30')
  await matrix(p, 'target')
  await tap(dlg(p), '快进并暂停')
  await p
    .locator('.time')
    .getByText(/第 30 日/)
    .waitFor()
  await tap(p, /封港一年/)
  await p.getByLabel('干预类型').waitFor()
  await tap(p, '预览变化')
  await button(p, '确认提交').waitFor()
  await matrix(p, 'preview')
  await tap(p, '取消预览')
  await tap(p, '取消干预')
  assert.match(await p.locator('.time').innerText(), /第 30 日/)
  // Build a shortage by actual player commands in this local disposable save.
  // The port closure alone can be offset by land trade and stored food.
  const until = async (day) => {
    await tap(p, '更多时间控制')
    await tap(dlg(p), '到指定日')
    await p.getByLabel('目标日').fill(String(day))
    await tap(dlg(p), '快进并暂停')
    await p
      .locator('.time')
      .getByText(new RegExp('第 ' + day + ' 日'))
      .waitFor()
  }
  const commit = async () => {
    await tap(p, '预览变化')
    await tap(p, '确认提交')
    await button(p, '取消干预').waitFor({ state: 'hidden' })
  }
  const stat = (name) => p.locator('.ec-kv').filter({ hasText: name }).first().locator('span').last()
  await tap(p, /封港一年/)
  await commit()
  await until(60)
  await tap(p.locator('.tabs'), '经济')
  const removed = Number((await stat('可用库存').getAttribute('title')).split(' ')[0])
  assert.ok(Number.isSafeInteger(removed) && removed > 0)
  await tap(p, '干预此地')
  await p.getByLabel('干预类型').selectOption('stock')
  await p.getByLabel('千分单位').fill(String(-removed))
  await commit()
  await until(90)
  await tap(p.locator('.tabs'), '经济')
  const cover = stat('当月口粮覆盖')
  const fraction = Number(await cover.getAttribute('title'))
  assert.ok(fraction > 0 && fraction < 1)
  await cover.scrollIntoViewIfNeeded()
  await matrix(p, 'shortage')
  await tap(p.locator('.tabs'), '贸易')
  const stock = await stat('进口缺口').innerText()
  assert.match(await stat('港口').innerText(), /人为关闭/)
  assert.match(await stat('海运到货').innerText(), /^0/)
  assert.match(stock, /[1-9]/)
  report.shortage = { removed, day: 90, coverage: fraction, importGap: stock }
  await matrix(p, 'imports')
  await tap(p, '更多时间控制')
  await tap(dlg(p), '回看历史')
  await p.getByLabel('目标日').fill('1')
  await matrix(p, 'history')
  await tap(dlg(p), '回看此刻')
  await p.locator('.historyBar').waitFor()
  await matrix(p, 'past')
  await tap(p, '建立分支')
  await p.locator('.historyBar').waitFor({ state: 'hidden' })
  await tap(p, '菜单')
  await matrix(p, 'menu')
  await tap(dlg(p), '平行世界')
  await tap(dlg(p), '对齐至同一天')
  await p.locator('.twin canvas').first().waitFor()
  await matrix(p, 'compare')
  await tap(dlg(p), '关闭')
  for (const [key, name] of Object.entries({
    museum: '历史博物馆',
    experiments: '对照实验',
    share: '分享',
    events: '事件年鉴',
    search: '搜索与关注',
    archive: '存档与导入',
  })) {
    await tap(p, '菜单')
    await tap(dlg(p), name)
    await matrix(p, key)
    if (key === 'archive') {
      await p
        .locator('input[type=file]')
        .setInputFiles({
          name: 'damaged.civsim',
          mimeType: 'application/octet-stream',
          buffer: Buffer.from('not a valid file'),
        })
      await p.getByRole('dialog', { name: '未能完成操作' }).waitFor()
      await matrix(p, 'rejected')
      await tap(dlg(p), '返回')
    }
    await tap(dlg(p), '关闭')
  }
  for (const font of [125, 200]) {
    await tap(p, '菜单')
    await tap(dlg(p), '设置')
    await p.getByLabel('文字大小').selectOption(String(font))
    assert.ok(await p.getByLabel('减少动态效果').isChecked())
    await matrix(p, 'settings-' + font)
    await tap(dlg(p), '关闭')
    await matrix(p, 'game-' + font)
    await tap(p, '菜单')
    await matrix(p, 'menu-' + font)
    await tap(dlg(p), '关闭')
  }
  await p.close()
}
try {
  if (process.argv[2] !== 'keys') await touch()
  if (process.argv[2] !== 'touch') await keyboard()
  assert.deepEqual(report.errors, [])
  assert.deepEqual(
    report.scenes.filter((s) => s.checks.length).map((s) => [s.name, s.checks]),
    [],
  )
  console.log('U03', report.scenes.length, 'views', report.keyboard, 'validated')
} finally {
  for (const p of browser.contexts().flatMap((c) => c.pages())) {
    await record(p, 'interrupted').catch(() => {})
    console.log((await p.locator('body').innerText()).slice(-550))
  }
  await writeFile(dir + '/result.json', JSON.stringify(report, null, 2))
  await browser.close()
  await serve.close()
}
