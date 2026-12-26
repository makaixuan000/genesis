import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { ops } from '../src/sim/commands'
import { worlds, config } from '../src/sim/config'
import { rulesHash } from '../src/archive/codec'
execFileSync(process.execPath, ['tools/rules.mjs'])
const read = (p: string) => readFileSync(p, 'utf8')
const store = read('src/store.ts'),
  ui = read('src/ui/Edit.tsx')
for (const key of Object.keys(ops)) assert(ui.includes(key), '缺少干预 ' + key)
for (const key of worlds.layers) assert(store.includes(key + ':'), '缺少图层 ' + key)
for (const preset of worlds.presets) config(preset.id)
const events = new Set<string>()
for (const path of readdirSync('src/sim', { recursive: true, encoding: 'utf8' })) {
  if (!path.endsWith('.ts')) continue
  const text = read('src/sim/' + path)
  assert(!/\bMath\.random\s*\(|\beval\s*\(/.test(text))
  for (const m of text.matchAll(/(?:emit\(\s*w,\s*|socialEvent\(\s*w,[^,]+,\s*)'([a-zA-Z]+)'/g))
    events.add(m[1]!)
}
for (const k of events) assert(store.includes(k + ':'), '事件模板 ' + k)
console.log('规则摘要', rulesHash, '·', events.size, '种直接事件 ·', Object.keys(ops).length, '类干预')
