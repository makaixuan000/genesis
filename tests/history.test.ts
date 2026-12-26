import 'fake-indexeddb/auto'
import { test, expect } from 'vitest'
import { Library, bookFor, lineOf, prefix, fork } from '../src/archive/library'
import { createWorld, advance, applyCommand } from '../src/sim/core'
import { cursor } from '../src/sim/config'
import { canonicalState, openEnvelope, envelope, parse, unpack, pack, canonical } from '../src/archive/codec'
test('H01 损坏最新快照后按原始日志恢复，原索引不被覆盖', async () => {
  const a = new Library(),
    w = createWorld()
  let b = await a.save(bookFor(w), w, 'genesis')
  b = await a.save(b, advance(w, 720))
  const p = lineOf(b).points.at(-1)!,
    id = p.snap.blocks.find((r) => r.id.startsWith('base#'))!.sha256
  a.memory.delete(id)
  await expect(a.load(p)).rejects.toThrow()
  const result = await a.recover(b)
  expect(result.complete).toBe(true)
  expect(canonicalState(result.world)).toEqual(canonicalState(w))
  expect(a.memory.has(id)).toBe(false)
  p.snap.root = 'damaged'
  const earlier = await a.recover(b)
  expect(earlier.complete).toBe(false)
  expect(earlier.world.day).toBe(0)
})
test('H01 轮换、命名保护、写入竞争与故障恢复', async () => {
  const a = new Library(),
    b = new Library()
  await a.start()
  await b.start()
  const w = createWorld(),
    book = bookFor(w)
  await a.select(book.id)
  await b.select(book.id)
  expect(b.readOnly).toBe(true)
  let current = await a.save(book, w, 'genesis')
  current = await a.save(current, w, 'manual', '春汛')
  for (let day = 1; day <= 11; day++) current = await a.save(current, advance(w, day))
  expect(lineOf(current).points.filter((p) => p.kind === 'auto')).toHaveLength(10)
  expect(lineOf(current).points.some((p) => p.name === '春汛')).toBe(true)
  for (const fail of ['QuotaExceededError', 'AbortError']) {
    a.fail = fail
    await expect(a.save(current, advance(w, w.day + 1))).rejects.toThrow(fail)
    const restored = await a.seek((await a.list())[0]!, { day: 11, seq: 0 })
    expect(restored.day).toBe(11)
  }
  await a.release()
  await b.select(book.id)
  expect(b.readOnly).toBe(false)
  await expect(a.save(current, w)).rejects.toThrow()
})
test('H02 H03 H04 分支前缀、同日重放、三类导出及导入', async () => {
  const a = new Library()
  let w = createWorld(),
    b = await a.save(bookFor(w), w, 'genesis')
  advance(w, 30)
  for (const changes of [
    [{ op: 'world', set: { aggression: 0 } }],
    [{ op: 'world', set: { researchRate: 0 } }],
  ]) {
    const before = cursor(w)
    w = applyCommand(w, changes)
    b = await a.save(b, w, 'after', '', { before, after: cursor(w), changes })
  }
  b = await a.save(b, advance(w, 90))
  const t = { day: 30, seq: 1 },
    forked = await a.seek(b, t)
  expect(forked.rules.aggression).toEqual(0)
  expect(forked.rules.researchRate).toBe(10)
  const original = canonicalState(w)
  fork(b, t, '少雨')
  b = await a.save(b, forked, 'fork')
  const sibling = structuredClone(b)
  fork(sibling, { day: 20, seq: 0 }, '祖先')
  expect(lineOf(sibling).parent).toBe(sibling.lines[0]!.id)
  b.lines[0]!.archived = true
  expect(prefix(b, lineOf(b)).log.length).toBe(1)
  expect(canonicalState(w)).toBe(original)
  for (const scope of ['state', 'branch', 'tree']) {
    const bytes = await a.export(b, forked, scope)
    const imported = a.inspect(bytes)
    expect(imported.book.id).not.toBe(b.id)
    expect(imported.book.lines).toHaveLength(scope === 'tree' ? 2 : 1)
    expect(canonicalState(advance(imported.world, 390))).toEqual(
      canonicalState(advance(structuredClone(forked), 390)),
    )
    expect(() => a.inspect(bytes.slice(0, -1))).toThrow()
    bytes[47] = bytes[47]! ^ 1
    expect(() => a.inspect(bytes)).toThrow()
  }
})
test('H03 分卷组合、乱序导入、缺页与重号，拒绝无效版本、循环和超限块', async () => {
  const repo = new Library(),
    w = createWorld(),
    b = await repo.save(bookFor(w), w, 'genesis')
  const parts = await repo.exportParts(b, w, 'tree', 80000)
  expect(parts.length).toBeGreaterThan(1)
  expect(canonicalState(repo.inspect([...parts].reverse()).world)).toBe(canonicalState(w))
  expect(() => repo.inspect(parts.slice(1))).toThrow()
  expect(() => repo.inspect([parts[1]!, ...parts.slice(1)])).toThrow()
  const bytes = await repo.export(b, w, 'branch')
  const { m, blocks } = openEnvelope(bytes),
    idx = blocks.get(m.indexBlock)!
  blocks.delete(m.indexBlock)
  for (const field of ['major', 'schema', 'raw', 'duplicate', 'cycle', 'journal', 'scope', 'tag']) {
    const tree = parse(unpack(idx))
    if (field === 'duplicate') tree.lines.push(tree.lines[0])
    if (field === 'cycle') tree.lines[0].parent = tree.active
    if (field === 'journal')
      tree.lines[0].log = [
        { before: { day: 0, seq: 0 }, after: { day: 0, seq: 1 }, changes: [{ op: 'unrecognized' }] },
      ]
    const entry = pack(canonical(tree))
    if (field === 'raw') entry.rawBytes = 8388609
    const file = envelope({ ...m, indexBlock: entry.id, scope: field === 'scope' ? 'future' : 'branch' }, [
      ...blocks.values(),
      entry,
    ])
    if (field === 'major') file[6] = 2
    if (field === 'tag') file[0] = 0
    if (field === 'schema') {
      const n = new DataView(file.buffer).getUint32(8, true)
      const json = parse(file.slice(44, 44 + n))
      json.schema = 9
      const { sha256 } = await import('@noble/hashes/sha2.js')
      const text = canonical(json)
      file.set(text, 44)
      file.set(sha256(text), 12)
    }
    expect(() => repo.inspect(file), field).toThrow()
  }
  expect((await repo.list()).length).toBe(1)
})
