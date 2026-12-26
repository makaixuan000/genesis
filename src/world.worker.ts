import { createWorld, advanceOneDay, applyCommand, project, population } from './sim/core'
import { check, cursor, cmp, integer, type Cursor, worlds } from './sim/config'
import { match, metrics } from './sim/metrics'
import type { Row, World } from './sim/state'
import { Library, bookFor, lineOf, prefix, fork, databaseName, type Book } from './archive/library'
import { experiment } from './sim/experiment'
import { canonicalState, engine, rulesHash } from './archive/codec'

const lib = new Library()
const ready = lib.start()
async function storageTight() {
  if (!lib.db || !navigator.storage?.estimate) return false
  try {
    const { usage, quota } = await navigator.storage.estimate()
    return !!quota && (usage ?? 0) >= 0.95 * quota
  } catch {
    return false
  }
}
const storageNotice = '浏览器存储已使用 95% 以上，已暂停长跑。请导出备份，释放空间后再试。'
let book: Book, w: World, history: World | undefined, proof: ReturnType<Library['inspect']> | undefined
let running = false,
  speed: number | 'max' = 30,
  until = 0,
  last = 0,
  credit = 0,
  timer = 0,
  actual = 0,
  rev = 0,
  lastPush = 0,
  lastSave = 0,
  req = 0,
  session = '',
  cancel = 0,
  stop: Row[] = [],
  all = false,
  reason = '',
  lock = false,
  conserve = false
const samples: number[][] = []
const results = new Map<number, Row>(),
  kept = new Map<number, { state: World; record: Row; at: Cursor; branch: string }>()
const retired = new Set<string>()
let queue = Promise.resolve()
const view = () => history || w
const send = (kind: string, data: Row = {}, id = req) => {
  const msg = {
    v: 1,
    session,
    branch: book?.active,
    req: id,
    rev: ++rev,
    kind,
    at: view() ? cursor(view()) : null,
    ...data,
  }
  postMessage(msg)
  return msg
}
const summary = (b: Book) => ({
  ...b,
  lines: b.lines.map((l) => ({
    ...l,
    points: l.points.map(({ snap, ...p }) => ({ ...p, root: snap.root })),
    log: l.log.map((c) => ({ ...c, changes: c.changes.map((x: Row) => ({ op: x.op })) })),
  })),
})
const frame = (full = true) => {
  lastPush = performance.now()
  send('FRAME', {
    world: project(view(), full),
    history: !!history,
    running,
    reason,
    actual,
    book: summary(book),
    readOnly: lib.readOnly,
    temporary: !lib.db,
    head: cursor(w),
    full,
  })
}
function pause(msg = '') {
  clearTimeout(timer)
  running = false
  credit = 0
  reason = msg
}
async function save(kind = 'auto', name = '', tx = w, cmd?: Row) {
  if (lib.readOnly || !book) return
  if (kind !== 'manual' && kind === 'auto' && !cmp(lineOf(book).head, tx)) return
  send('SAVING')
  try {
    book = await lib.save(book, tx, kind, name, cmd)
    lastSave = performance.now()
    send('SAVE_OK', { persisted: cursor(tx) })
  } catch (e) {
    pause('保存失败，请导出备份')
    send('SAVE_ERROR', { detail: String(e) })
    throw e
  }
}
async function halt(msg = '') {
  pause(msg)
  if (!w) return
  frame()
  await save()
  frame()
}
function guard() {
  check(w && !history && !lib.readOnly && !lock, '当前仅可查看，请建立分支或恢复存档')
}
function schedule(delay = 0) {
  timer = setTimeout(() => {
    queue = queue.then(pump).catch((e) => {
      pause('运行出错，已停止')
      send('ERROR', { detail: String(e) }, 0)
      frame()
    })
  }, delay) as unknown as number
}
function triggered(before: number) {
  const events = w.events.slice(before),
    hits = stop.filter((r) => !r.fired && match(w, r, events)).filter((r) => !r.first || !r.seen)
  const reasons = all && hits.length !== stop.length ? [] : hits.map((r) => r.label)
  if (reasons.length) for (const r of hits) if (r.once) r.fired = true
  if (w.extinct) reasons.push('全球灭绝，可回溯或迁入')
  if (w.seaWarning?.day === w.day) reasons.push('海面变化受阻，已保留原地形。请先安置居民，下个十年将再尝试')
  if (w.day >= until) reasons.push('已到目标日')
  return reasons.join(' · ')
}
async function pump() {
  if (!running) return
  const now = performance.now()
  if (speed !== 'max')
    credit = Math.min(credit + speed * Math.min(1, (now - last) / 1000), Math.max(1, speed * 0.25))
  last = now
  while (performance.now() - now < (conserve ? 4 : 8) && (speed === 'max' || credit >= 1)) {
    const start = w.events.length
    try {
      advanceOneDay(w)
    } catch (e) {
      lock = true
      pause('模拟核账失败')
      const bad = w.day
      w = await lib.seek(book, lineOf(book).head)
      frame()
      throw Error('第 ' + bad + ' 日已回滚到最近存档。' + e)
    }
    if (speed !== 'max') credit--
    const why = triggered(start)
    if (w.day % 3600 === 0) await save('checkpoint')
    if (why) {
      await halt(why)
      return
    }
  }
  samples.push([now, w.day])
  while (samples.length > 2 && samples[1]![0]! < now - 2000) samples.shift()
  actual = Math.round(((w.day - samples[0]![1]!) * 1000) / Math.max(1, now - samples[0]![0]!))
  if (now - lastSave > 30000) {
    await save()
    if (await storageTight()) {
      pause(storageNotice)
      frame()
      return
    }
  }
  if (now - lastPush > (speed === 'max' || conserve ? 350 : 120)) frame(false)
  schedule(speed === 'max' ? (conserve ? 10 : 0) : Math.min(80, Math.max(1, ((1 - credit) * 1000) / speed)))
}
function activate() {
  pause()
  history = undefined
  lock = false
  actual = 0
  lastSave = performance.now()
  kept.clear()
  frame()
}
async function seek(t: Cursor, id: number, line = lineOf(book)) {
  const control = (day: number) => {
    check(id > cancel, '请求已取消')
    send('PROGRESS', { progress: { done: day, total: t.day } }, id)
  }
  const result = await lib.seek(book, t, control, line, history)
  check(id > cancel, '请求已取消')
  return result
}
async function dispatch(r: Row): Promise<any> {
  await ready
  const { kind } = r
  if (kind === 'LIST') return (await lib.list()).map(summary)
  if (kind === 'OTHER_PATHS') {
    if (!lib.db || !indexedDB.databases) return false
    return (await indexedDB.databases()).some(
      (d) => d.name?.startsWith('genesis/v1/') && d.name !== databaseName,
    )
  }
  if (kind === 'GENERATE') {
    const v = createWorld(r.config, {}, (stage) => send('PROGRESS', { progress: { stage } }))
    return project(v)
  }
  if (kind === 'NEW') {
    const world = createWorld(r.config, {}, (stage) => send('PROGRESS', { progress: { stage } }))
    const b = bookFor(world)
    await lib.select(b.id)
    send('PROGRESS', { progress: { stage: '写入创世存档' } })
    try {
      book = await lib.save(b, world, 'genesis')
    } catch {
      lib.db = undefined
      book = await lib.save(b, world, 'genesis')
    }
    w = world
    activate()
    return
  }
  if (kind === 'OPEN') {
    pause()
    const b = (await lib.list()).find((b) => b.id === r.id)
    check(b, '该世界不存在')
    check(b.engine === engine && b.rulesHash === rulesHash, '存档版本不同，请使用原版恢复。原存档未修改。')
    const l = lineOf(b, r.line || b.active)
    b.active = l.id
    const world = await lib.seek(b, l.head, undefined, l)
    await lib.select(b.id)
    book = b
    w = world
    if (!lib.readOnly) book = await lib.persist(book, new Map())
    activate()
    return
  }
  if (kind === 'RECOVER') {
    proof = undefined
    const original = (await lib.list()).find((b) => b.id === r.id)
    check(original, '找不到原世界')
    const { world, complete } = await lib.recover(original)
    const b = bookFor(world),
      stage = new Library()
    b.title = original.title + ' · 恢复副本'
    const draft = await stage.save(b, world, 'recovered', '恢复起点')
    proof = { book: { ...draft, revision: 0 }, world, blocks: stage.memory, scope: 'state' }
    return {
      title: b.title,
      lines: 1,
      head: cursor(world),
      start: cursor(world),
      rules: world.auto.length,
      engine: b.engine,
      recovery: true,
      complete,
      size: [...stage.memory.values()].reduce((n, v) => n + v.packedBytes, 0),
    }
  }
  if (kind === 'IMPORT') {
    proof = undefined
    proof = lib.inspect(
      r.volumes ? r.volumes.map((v: ArrayBuffer) => new Uint8Array(v)) : new Uint8Array(r.bytes),
    )
    return {
      title: proof.book.title,
      lines: proof.book.lines.length,
      head: cursor(proof.world),
      rules: proof.world.auto.length,
      scope: proof.scope,
      engine: proof.book.engine,
      start: lineOf(proof.book).earliest,
    }
  }
  if (kind === 'ACCEPT') {
    check(proof, '请先选择文件')
    await lib.select(proof.book.id)
    book = await lib.persist(proof.book, proof.blocks)
    w = proof.world
    proof = undefined
    activate()
    return
  }
  if (kind === 'CLOSE') {
    pause()
    if (book) await save()
    await lib.release()
    history = undefined
    return
  }
  check(w, '请先打开一个世界')
  if (kind === 'VIEW' || kind === 'PAUSE') {
    await halt(r.reason)
    return
  }
  if (kind === 'SAVE') {
    pause()
    check(!history && !lib.readOnly, '只读视图不能保存')
    await save(r.name ? 'manual' : 'auto', r.name)
    frame()
    return
  }
  if (kind === 'YEARBOOK') return { years: view().years, events: view().events }
  if (kind === 'HASH') return canonicalState(view())
  if (kind === 'EXPORT')
    return r.volumes ? lib.exportParts(book, view(), r.scope) : lib.export(book, view(), r.scope)
  if (kind === 'RETURN') {
    history = undefined
    pause()
    frame()
    return
  }
  if (kind === 'SEEK') {
    pause()
    await save()
    history = await seek(r.at, r.req)
    frame()
    return
  }
  if (kind === 'FORK') {
    pause()
    check(!lib.readOnly, '另一个标签页正在编辑')
    await save()
    const world = r.at ? await seek(r.at, r.req) : view(),
      b = structuredClone(book)
    fork(b, world, r.name)
    book = await lib.save(b, world, 'fork', r.name)
    w = world
    activate()
    return
  }
  if (kind === 'ARCHIVE' || kind === 'MARK') {
    check(!lib.readOnly, '当前只读')
    const b = structuredClone(book)
    if (kind === 'ARCHIVE') {
      check(r.line !== book.active, '不能归档当前线')
      lineOf(b, r.line).archived = r.hide
    } else
      b.marks.push({ name: String(r.name).slice(0, 60), at: cursor(view()), branch: b.active, city: r.city })
    book = await lib.persist(b, new Map())
    frame()
    return
  }
  if (kind === 'PAIR') {
    const a = lineOf(book, r.a),
      b = lineOf(book, r.b)
    const worlds = []
    for (const l of [a, b]) {
      const seq =
        prefix(book, l)
          .log.filter((c) => c.after.day === r.day)
          .at(-1)?.after.seq ?? (l.earliest.day === r.day ? l.earliest.seq : 0)
      worlds.push(project(await seek({ day: r.day, seq }, r.req, l)))
    }
    return worlds
  }
  if (kind === 'TEST') {
    pause()
    await save()
    kept.clear()
    const start = view()
    return experiment(
      start,
      r.params,
      (x) => send('PROGRESS', { progress: x }, r.req),
      () => cancel >= r.req,
      (state, record) => {
        if (!r.params.batch) kept.set(record.group, { state, record, at: cursor(start), branch: book.active })
      },
    )
  }
  if (kind === 'KEEP') {
    const held = kept.get(r.group)
    check(held && held.branch === book.active && !lib.readOnly, '请重新运行当前线实验')
    const b = structuredClone(book),
      original = b.active,
      l = fork(b, held.at, r.name)
    const start = await seek(held.at, r.req)
    // Prepare the branch privately. A failed or interrupted job cannot expose half a timeline.
    const stage = new Library()
    let next = await stage.save(b, start, 'fork', l.name),
      copy = start
    if (held.record.changes.length) {
      copy = applyCommand(start, held.record.changes)
      next = await stage.save(next, copy, 'after', '实验分歧', {
        before: held.at,
        after: cursor(copy),
        changes: held.record.changes,
      })
    }
    const end = held.state.day - (held.state.day % 3600)
    let lastTick = performance.now()
    while (copy.day < end) {
      advanceOneDay(copy)
      if (copy.day % 3600 === 0) next = await stage.save(next, copy, 'checkpoint')
      if (performance.now() - lastTick > 35) {
        send('PROGRESS', { progress: { done: copy.day, total: held.state.day } })
        await new Promise((res) => setTimeout(res, 0))
        check(r.req > cancel, '请求已取消')
        lastTick = performance.now()
      }
    }
    next = await stage.save(next, held.state, 'experiment', l.name)
    next.active = original
    next.revision = book.revision
    book = await lib.persist(next, stage.memory)
    frame()
    return
  }
  guard()
  switch (kind) {
    case 'RATE': {
      check(worlds.daysPerSecond.includes(r.speed) && r.speed, '未知速度')
      if (running) {
        clearTimeout(timer)
        speed = r.speed
        credit = 0
        last = performance.now()
        schedule()
      }
      return
    }
    case 'PLAY': {
      check(!w.extinct, '人口已归零，请回溯或定居')
      check(!(await storageTight()), storageNotice)
      check(worlds.daysPerSecond.includes(r.speed) && r.speed, '未知速度')
      until = r.until == null ? Number.MAX_SAFE_INTEGER : integer(r.until, w.day + 1)
      pause()
      samples.length = 0
      samples.push([performance.now(), w.day])
      speed = r.speed
      stop = r.stops || []
      all = !!r.all
      conserve = !!r.conserve
      for (const t of stop) if (t.kind === 'cross') match(w, t, [], true)
      running = true
      frame(false)
      last = performance.now()
      schedule()
      return
    }
    case 'STEP':
      check(!running, '请先暂停')
      advanceOneDay(w)
      if (w.day % 3600 === 0) await save('checkpoint')
      await halt(w.extinct ? '全球灭绝' : '单步完成')
      return
    case 'PREVIEW':
    case 'APPLY': {
      check(!running, '请先暂停')
      const next = applyCommand(w, r.changes, r.at)
      const result = {
        before: metrics(w),
        after: metrics(next),
        events: next.events.slice(w.events.length),
        effects: next.effects.length,
        at: cursor(next),
        changes: r.changes,
        root: canonicalState(next),
      }
      if (kind === 'APPLY') {
        check(r.root === result.root, '预览已过期，请重新预览')
        await save('before', '干预前')
        await save('after', '干预后', next, {
          schema: 1,
          id: next.day + '.' + next.seq,
          before: cursor(w),
          after: cursor(next),
          changes: r.changes,
          root: result.root,
        })
        w = next
        reason = '干预已记入年鉴'
        frame()
      }
      return result
    }
    default:
      throw Error('未知请求')
  }
}
onmessage = (e) => {
  const r = e.data
  if (r.v !== 1) return
  if (r.kind === 'CANCEL') {
    cancel = Math.max(cancel, r.targetReq)
    return
  }
  if (r.kind === 'PAUSE') running = false
  queue = queue
    .then(async () => {
      if (session !== r.session) {
        if (retired.has(r.session)) {
          postMessage({ kind: 'ERROR', v: 1, session: r.session, req: r.req, detail: 'REQ_EXPIRED' })
          return
        }
        if (session) retired.add(session)
        session = r.session
        results.clear()
        req = 0
      }
      if (r.req <= req) {
        const prev = results.get(r.req)
        if (prev) postMessage(prev)
        else send('ERROR', { detail: 'REQ_EXPIRED' }, r.req)
        return
      }
      req = r.req
      try {
        const result = await dispatch(r)
        const reply = send('ACK', { result }, r.req)
        if (!['LIST', 'GENERATE', 'EXPORT', 'PAIR', 'TEST'].includes(r.kind)) results.set(r.req, reply)
        if (results.size > 40) results.delete(results.keys().next().value!)
      } catch (e) {
        const detail = e instanceof Error ? e.message : String(e)
        results.set(r.req, send('ERROR', { detail }, r.req))
      }
    })
    .catch((err) => {
      pause()
      send('ERROR', { detail: String(err) }, 0)
    })
}
setInterval(async () => {
  if (lib.current && !lib.readOnly && !(await lib.claim(lib.current, false, true))) {
    lib.readOnly = true
    pause('另一标签页已接管')
    frame()
  }
}, 5000)
