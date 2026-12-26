// Stress overlapping history seeks through the public controls of the production build.
import { preview } from 'vite'
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
mkdirSync('reports', { recursive: true })
const server = await preview({
  base: '/',
  build: { outDir: process.argv[2] || 'dist' },
  preview: { port: 0, host: '127.0.0.1', open: false },
})
const browser = await chromium.launch(process.platform === 'win32' ? { channel: 'chrome' } : {})
const log = { browser: browser.version(), seeks: [], errors: [], ok: false }
try {
  const p = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'zh-CN' })
  p.on('pageerror', (e) => log.errors.push(e.message))
  p.on('console', (e) => {
    if (e.type() === 'error') log.errors.push(e.text())
  })
  const btn = (name) => p.getByRole('button', { name, exact: true })
  const clock = p.locator('.gameBottom .time small')
  const slider = p.getByLabel('时间轴', { exact: true })
  const idle = () => p.locator('.working').waitFor({ state: 'hidden' })
  async function expectDay(day, mode = '回看中') {
    await clock
      .filter({ hasText: '第 ' + day + ' 日' })
      .filter({ hasText: mode })
      .waitFor({ timeout: 90000 })
    await idle()
  }
  await p.goto(server.resolvedUrls.local[0])
  await btn('自定义世界').click()
  await btn('创世').click()
  await expectDay(0, '已暂停')
  await btn('到指定日').click()
  await p.getByLabel('目标日', { exact: true }).fill('36000')
  await btn('快进并暂停').click()
  await expectDay(36000, '已暂停')
  await p
    .locator('.gameTop .status')
    .filter({ hasText: /^本机已保存$/ })
    .waitFor()
  const before = await p.locator('aside h2,aside h3').first().innerText()
  let draw = 2519
  for (let i = 0; i < 5; i++) {
    draw = (draw * 48271) % 2147483647
    const start = (1 + (draw % 9)) * 3600 - 1,
      end = (draw % 2086) + 1
    await slider.fill(String(start))
    await p.locator('.scrub-note').waitFor()
    await slider.press('Enter')
    await btn('取消').waitFor()
    if (i % 2 === 0) await btn('取消').click()
    await slider.fill(String(end))
    await slider.press('Enter')
    await expectDay(end)
    assert.equal(await slider.inputValue(), String(end))
    log.seeks.push({ start, end, cancel: i % 2 === 0 ? 'button' : 'superseded' })
    await btn('返回现在').click()
    await expectDay(36000, '已暂停')
  }
  const box = await slider.boundingBox()
  await p.mouse.move(box.x + box.width - 8, box.y + box.height / 2)
  await p.mouse.down()
  await p.mouse.move(box.x + box.width * 0.42, box.y + box.height / 2, { steps: 8 })
  await p.locator('.scrub-note').waitFor()
  const selected = Number(await slider.inputValue())
  await p.mouse.up()
  await expectDay(selected)
  log.drag = selected
  await btn('返回现在').click()
  await expectDay(36000, '已暂停')
  assert.equal(await p.locator('aside h2,aside h3').first().innerText(), before)
  assert.deepEqual(log.errors, [])
  log.ok = true
} finally {
  await browser.close()
  await server.close()
  writeFileSync('reports/seek.json', JSON.stringify(log, null, 2))
  console.log(log)
}
