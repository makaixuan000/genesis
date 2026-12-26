// Standalone projection checks. The game output never contains this harness.
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { strict as assert } from 'node:assert'
import { chromium } from 'playwright'
const esbuild = createRequire(import.meta.resolve('vite'))('esbuild')
const build = await esbuild.build({
  stdin: {
    loader: 'tsx',
    resolveDir: process.cwd(),
    contents: `
   import React from 'react'
   import {createRoot} from 'react-dom/client'
   import {createWorld,advance} from './src/sim/core'
   import {canonicalState} from './src/archive/codec'
   import Atlas from './src/map/Atlas'
   const root=createRoot(document.getElementById('atlas'))
   const w=createWorld('strait')
   advance(w,30)
   const options={
    w,layer:'political',overlays:['routes','events'],selected:1,
    onSelect:(id,tile)=>{window.picked={id,tile}},
    onBrush:(tiles,erase)=>{window.painted={tiles,erase}},
    onCamera:cam=>{window.camera=cam},
    reduced:true
   }
   window.paint=async o=>{
    Object.assign(options,o)
    root.render(<Atlas {...options}/>)
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
   }
   window.digest=()=>canonicalState(w)
   window.cityName=name=>{const old=w.cities[0].name;w.cities[0].name=name;return old}
   window.redraw=async()=>{
    let times=[]
    for(let k=0;k<12;k++){
     const a=performance.now()
     await window.paint({selected:1+k%3})
     times.push(performance.now()-a)
    }
    return times.sort((a,b)=>a-b)
   }
   window.viewport=()=>{const c=document.querySelector('canvas:not([hidden])');return [c.width,c.height]}
  `,
  },
  write: false,
  bundle: true,
  platform: 'browser',
  format: 'iife',
  jsx: 'automatic',
  outdir: 'test-browser',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const path = 'reports/atlas'
await mkdir(path, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || (process.platform === 'win32' ? 'chrome' : undefined),
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
})
const errors = []
async function pageFor(width, height, hasTouch) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.setContent(
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><div id="atlas"></div></html>',
  )
  await page.addStyleTag({ content: build.outputFiles.find((x) => x.path.endsWith('.css')).text })
  await page.addScriptTag({ content: build.outputFiles.find((x) => x.path.endsWith('.js')).text })
  return page
}
const report = { browser: browser.version(), layers: [], errors }
async function shot(page, key) {
  await page.screenshot({ path: path + '/' + key + '.png' })
}
try {
  const page = await pageFor(1260, 812, false)
  const p = (opts = {}) => page.evaluate((o) => window.paint(o), opts)
  const root = await page.evaluate(() => window.digest())
  report.world = root
  await p({ canvasOnly: true })
  const target = page.locator('.atlas-viewport')
  await target.focus()
  await page.keyboard.press('Home')
  await p()
  const fit = await page.evaluate(() => window.camera)
  assert.equal(fit.z, 1)
  await page.keyboard.press('=')
  await p()
  assert.ok(await page.evaluate(() => window.camera.z > 1))
  await page.keyboard.press('ArrowRight')
  await p()
  const moved = await page.evaluate(() => window.camera)
  assert.notEqual(moved.x, fit.x)
  await page.mouse.move(500, 400)
  await page.mouse.wheel(0, -225)
  await page.waitForTimeout(250)
  const cam = await page.evaluate(() => window.camera)
  assert.ok(cam.z > moved.z)
  const keys = [
    'terrain',
    'political',
    'population',
    'economy',
    'military',
    'trade',
    'technology',
    'culture',
    'faith',
    'happiness',
    'climate',
    'diplomacy',
    'food',
  ]
  for (const key of keys) {
    await p({ layer: key })
    assert.deepEqual(await page.evaluate(() => window.camera), cam)
    const label = await page.getByRole('button', { name: '图例详情' }).innerText()
    report.layers.push(label.split('\n')[0])
    if (['terrain', 'political', 'trade', 'climate', 'food'].includes(key)) await shot(page, key)
  }
  assert.equal(new Set(report.layers).size, keys.length)
  await p({ layer: 'political', focus: { tile: 6553, zoom: 5 } })
  await page.mouse.move(660, 440)
  await page.mouse.down()
  await page.mouse.move(782, 550, { steps: 5 })
  await page.mouse.up()
  assert.equal(await page.evaluate(() => window.picked), undefined)
  for (const tool of ['circle', 'rect', 'erase']) {
    await p({ brush: 3, brushTool: tool })
    await page.mouse.move(620, 360)
    await page.mouse.down()
    await page.mouse.move(690, 412, { steps: 4 })
    await page.mouse.up()
    const painted = await page.evaluate(() => window.painted)
    assert.ok(painted.tiles.length > 5)
    assert.equal(painted.erase, tool === 'erase')
    assert.equal(new Set(painted.tiles).size, painted.tiles.length)
  }
  const old = await page.evaluate(() => window.cityName('云深不知处大河入海北岸贸易港联合市中心'))
  await p({ focus: { tile: await page.evaluate(() => window.picked?.tile || 19573), zoom: 3 }, brush: 0 })
  await p()
  await shot(page, 'long-name')
  await page.evaluate((v) => window.cityName(v), old)
  await p({ canvasOnly: false })
  await page.waitForTimeout(1300)
  const enabled = (await page.locator('canvas').count()) === 2
  report.webgl = enabled
  if (enabled) {
    await page.evaluate(() =>
      document.querySelector('canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(),
    )
    await page.locator('.atlas-restore').waitFor({ state: 'visible' })
    await shot(page, 'fallback')
    await page.mouse.click(581, 442)
    assert.ok(await page.evaluate(() => window.picked.tile >= 0))
    await page.locator('.atlas-restore').click()
    await page.waitForFunction(() => document.querySelectorAll('canvas').length === 2)
    report.restored = true
  }
  await p({ canvasOnly: true, low: true })
  assert.equal(await page.evaluate(() => window.digest()), root)
  await page.close()
  const mobile = await pageFor(390, 654, true)
  await mobile.evaluate(() => window.paint({ canvasOnly: true, layer: 'trade' }))
  await shot(mobile, 'touch')
  await mobile.touchscreen.tap(195, 286)
  assert.ok(await mobile.evaluate(() => window.picked.tile >= 0))
  const touch = await mobile.context().newCDPSession(mobile)
  const fingers = async (type, dx) =>
    touch.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: dx
        ? [
            { id: 0, x: 195 - dx, y: 260 },
            { id: 1, x: 195 + dx, y: 260 },
          ]
        : [],
    })
  await mobile.evaluate(() => window.paint({ brush: 4, brushTool: 'circle' }))
  await fingers('touchStart', 40)
  await fingers('touchMove', 65)
  await fingers('touchMove', 90)
  await fingers('touchEnd', 0)
  await mobile.waitForTimeout(200)
  assert.equal(await mobile.evaluate(() => window.painted), undefined)
  assert.ok(await mobile.evaluate(() => window.camera.z > 1))
  await shot(mobile, 'pinch')
  assert.equal(await mobile.evaluate(() => window.digest()), root)
  assert.deepEqual(errors, [])
  report.keys = 'Home / + / ArrowRight / wheel / drag / circle / rect / erase'
  report.touch = 'tap / pinch / brush cancellation'
  await writeFile(path + '/result.json', JSON.stringify(report, null, 2))
  console.log(report)
} finally {
  await browser.close()
}
