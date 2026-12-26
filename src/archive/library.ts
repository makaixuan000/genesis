import {
  snapshot,
  pack,
  decode,
  unpack,
  canonical,
  parse,
  engine,
  rulesHash,
  volumes,
  openVolumes,
  hash,
  concat,
  type Block,
  type Snapshot,
} from './codec'
import { check, integer, cursor, cmp, worlds, type Cursor, config, inputs } from '../sim/config'
import { invariant, advanceOneDay, applyCommand, createWorld } from '../sim/core'
import type { Row, World } from '../sim/state'
import { ruleShape, ops } from '../sim/commands'

export type Point = { id: string; at: Cursor; kind: string; name: string; snap: Snapshot; time: number }
export type Line = {
  id: string
  name: string
  head: Cursor
  parent: string
  forkAt: Cursor
  earliest: Cursor
  points: Point[]
  log: Row[]
  archived?: boolean
}
export type Book = {
  id: string
  title: string
  startYear: number
  preset: string
  active: string
  lines: Line[]
  revision: number
  time: number
  rulesHash: string
  engine: string
  marks: Row[]
}
const uid = () => crypto.randomUUID()
const pointId = (c: Cursor) => c.day + '.' + c.seq
const fresh = (w: World): Line => ({
  id: uid(),
  name: '主线',
  head: cursor(w),
  parent: '',
  forkAt: cursor(w),
  earliest: cursor(w),
  points: [],
  log: [],
})
export function bookFor(w: World): Book {
  const root = fresh(w)
  return {
    id: uid(),
    title: worlds.presets.find((p) => p.id === w.preset)!.name,
    startYear: w.config.startYear,
    preset: w.preset,
    active: root.id,
    lines: [root],
    revision: 0,
    time: 0,
    engine,
    rulesHash,
    marks: [],
  }
}
export function lineOf(book: Book, id = book.active) {
  const l = book.lines.find((l) => l.id === id)
  check(l, '没有这条时间线')
  return l
}
export function prefix(book: Book, line: Line, t: Cursor = line.head) {
  const points: Point[] = [],
    log: Row[] = [],
    seen = new Set<string>()
  let l = line,
    end = t
  check(cmp(end, l.head) <= 0 && cmp(end, l.earliest) >= 0, '超出可回看的日期')
  while (true) {
    check(!seen.has(l.id), '循环父链')
    seen.add(l.id)
    points.unshift(...l.points.filter((p) => cmp(p.at, end) <= 0))
    log.unshift(...l.log.filter((c) => cmp(c.after, end) <= 0))
    if (!l.parent) break
    if (cmp(l.forkAt, end) < 0) end = l.forkAt
    l = lineOf(book, l.parent)
  }
  return { points, log }
}
export function fork(book: Book, at: Cursor, name: string) {
  let p = lineOf(book)
  while (p.parent && cmp(at, p.forkAt) < 0) p = lineOf(book, p.parent)
  check(cmp(at, p.earliest) >= 0 && cmp(at, p.head) <= 0)
  const line: Line = {
    ...p,
    id: uid(),
    name: name.trim().slice(0, 40) || '分支 ' + book.lines.length,
    parent: p.id,
    forkAt: cursor(at),
    head: cursor(at),
    log: [],
    points: [],
    archived: false,
  }
  book.lines.push(line)
  book.active = line.id
  return line
}
function attach(line: Line, snap: Snapshot, kind: string, name: string) {
  if (kind === 'auto') {
    const autos = line.points.filter((p) => p.kind === 'auto' && cmp(p.at, snap.cursor) !== 0).slice(-9)
    line.points = line.points.filter((p) => p.kind !== 'auto' || autos.includes(p))
  }
  line.head = snap.cursor
  const p = { id: uid(), at: snap.cursor, kind, name, snap, time: Date.now() }
  line.points.push(p)
  return p
}
export const databaseName =
  'genesis/v1' + (typeof location !== 'undefined' ? new URL('.', location.href).pathname : '/')
function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(databaseName, 1)
    req.onupgradeneeded = () => {
      for (const k of ['worlds', 'blocks', 'lease', 'jobs'])
        req.result.createObjectStore(k, { keyPath: 'id' })
    }
    req.onsuccess = () => {
      const db = req.result
      db.onversionchange = () => db.close()
      resolve(db)
    }
    req.onerror = () => reject(req.error)
  })
}
const read = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
export class Library {
  db?: IDBDatabase
  token = uid()
  memory = new Map<string, Block>()
  records = new Map<string, Book>()
  known = new Set<string>()
  readOnly = false
  unlock?: () => void
  current = ''
  fail = ''
  async start() {
    if (!this.db)
      try {
        this.db = await open()
      } catch {
        this.db = undefined
      }
  }
  async list(): Promise<Book[]> {
    const books = this.db
      ? await read(this.db.transaction('worlds').objectStore('worlds').getAll())
      : Array.from(this.records.values())
    return books.sort((a, b) => b.time - a.time)
  }
  async claim(id: string, release = false, heartbeat = false) {
    if (!this.db) return true
    const t = this.db.transaction('lease', 'readwrite'),
      s = t.objectStore('lease')
    const ok = await new Promise<boolean>((resolve, reject) => {
      let won = false
      const req = s.get(id)
      req.onsuccess = () => {
        const item = req.result
        if (
          item?.token === this.token ||
          (!heartbeat && (!item || item.expires < Date.now() || this.unlock))
        ) {
          if (release) s.delete(id)
          else s.put({ id, token: this.token, expires: Date.now() + 30000 })
          won = true
        }
      }
      t.oncomplete = () => resolve(won)
      t.onabort = () => reject(t.error)
    })
    return ok
  }
  async select(id: string) {
    this.known.clear()
    if (this.current && id !== this.current) await this.release()
    if (this.db && typeof navigator !== 'undefined' && navigator.locks && !this.unlock) {
      const won = await new Promise<boolean>((resolve, reject) => {
        navigator.locks
          .request(databaseName + id, { ifAvailable: true }, (lock) => {
            if (!lock) {
              resolve(false)
              return
            }
            return new Promise<void>((release) => {
              this.unlock = release
              resolve(true)
            })
          })
          .catch(reject)
      })
      if (!won) {
        this.readOnly = true
        this.current = id
        return
      }
    }
    this.readOnly = !(await this.claim(id))
    this.current = id
  }
  async release() {
    if (this.current && !this.readOnly) await this.claim(this.current, true)
    this.unlock?.()
    this.unlock = undefined
    this.current = ''
    this.readOnly = false
  }
  async persist(book: Book, blocks: Map<string, Block>) {
    check(!this.readOnly, '其他标签页正在写入，本页只读')
    const next = { ...book, revision: book.revision + 1, time: Date.now() }
    const obsolete = new Set<string>()
    const retire = (old: Book | undefined) => {
      if (!old) return
      const active = lineOf(next)
      const previous = old.lines.find((l) => l.id === active.id)
      if (!previous) return
      const kept = new Set(active.points.map((p) => p.id))
      for (const p of previous.points)
        if (p.kind === 'auto' && !kept.has(p.id)) {
          for (const ref of p.snap.blocks) obsolete.add(ref.sha256)
        }
    }
    const protect = (b: Book) => {
      for (const l of b.lines)
        for (const p of l.points) for (const ref of p.snap.blocks) obsolete.delete(ref.sha256)
    }
    if (this.db) {
      const tx = this.db.transaction(['lease', 'worlds', 'blocks'], 'readwrite'),
        worlds = tx.objectStore('worlds'),
        chunks = tx.objectStore('blocks')
      await new Promise<void>((resolve, reject) => {
        const lease = tx.objectStore('lease').get(book.id),
          prev = worlds.get(book.id)
        let error = ''
        prev.onsuccess = () => {
          if ((prev.result?.revision ?? 0) !== book.revision || lease.result?.token !== this.token) {
            error = '保存冲突，另一个标签页正在使用此世界'
            tx.abort()
            return
          }
          retire(prev.result)
          for (const b of blocks.values()) chunks.put(b)
          worlds.put(next)
          if (obsolete.size) {
            protect(next)
            if (obsolete.size) {
              const scan = worlds.openCursor()
              scan.onsuccess = () => {
                const c = scan.result
                if (c) {
                  if (c.key !== next.id) protect(c.value)
                  if (obsolete.size) c.continue()
                } else for (const key of obsolete) chunks.delete(key)
              }
            }
          }
          if (this.fail) {
            error = this.fail
            tx.abort()
          }
        }
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(Error(error || tx.error?.name || '写入中断'))
      })
    } else {
      retire(this.records.get(book.id))
      for (const [k, b] of blocks) this.memory.set(k, b)
      this.records.set(book.id, structuredClone(next))
      if (obsolete.size) {
        for (const b of this.records.values()) protect(b)
        for (const id of obsolete) this.memory.delete(id)
      }
    }
    if (obsolete.size) this.known.clear()
    for (const k of blocks.keys()) this.known.add(k)
    return next
  }
  async save(current: Book, w: World, kind = 'auto', name = '', command?: Row) {
    const book = structuredClone(current),
      l = lineOf(book)
    check(cmp(w, l.head) >= 0, '禁止覆盖历史')
    const latest = l.points.at(-1)
    if (kind === 'auto' && latest && cmp(latest.at, w) === 0) return current
    const pending = new Map<string, Block>()
    const snap =
      latest && !cmp(latest.at, w)
        ? latest.snap
        : snapshot(w, (ref, bytes) => {
            if (!this.known.has(ref.sha256) && !pending.has(ref.sha256)) pending.set(ref.sha256, pack(bytes))
          })
    if (command) l.log.push(command)
    attach(l, snap, kind, name)
    return this.persist(book, pending)
  }
  async fetch(refs: string[]) {
    const ids = [...new Set(refs)]
    if (!this.db) return new Map(ids.map((id) => [id, this.memory.get(id)!]))
    const s = this.db.transaction('blocks').objectStore('blocks')
    const data = await Promise.all(ids.map((id) => read(s.get(id))))
    return new Map<string, Block>(ids.map((id, i) => [id, data[i]]))
  }
  async load(p: Point) {
    const blocks = await this.fetch(p.snap.blocks.map((b) => b.sha256))
    const w = decode(p.snap, (id) => blocks.get(id)!)
    for (const k of blocks.keys()) this.known.add(k)
    return w
  }
  // Rebuild without publishing a new head until the player accepts a verified copy.
  async recover(book: Book) {
    check(book.engine === engine && book.rulesHash === rulesHash, '请用创建此存档的版本恢复，原档已保留')
    const l = lineOf(book),
      all = prefix(book, l),
      target = l.points.at(-1)!
    for (const p of all.points.reverse()) {
      let source: World
      try {
        source = await this.load(p)
        invariant(source)
      } catch {
        continue
      }
      if (cmp(p.at, l.head) === 0) return { world: source, complete: true }
      try {
        const rebuilt = await this.seek(book, l.head, undefined, {
          ...l,
          parent: '',
          points: [p],
          log: all.log,
        })
        invariant(rebuilt)
        if (snapshot(rebuilt).root === target.snap.root) return { world: rebuilt, complete: true }
      } catch {
        /* Keep the last intact point if the journal cannot reconstruct the head. */
      }
      return { world: source, complete: false }
    }
    throw Error('没有完整且可验证的恢复点。原存档未改动，请使用先前下载的备份。')
  }
  async seek(book: Book, t: Cursor, control?: (day: number) => void, line = lineOf(book), previous?: World) {
    integer(t.day)
    integer(t.seq)
    const { points, log } = prefix(book, line, t)
    let w: World | undefined
    // Advance from a verified read-only projection when it is newer than the last checkpoint.
    // A private copy keeps cancellation from leaking a partial day into the prior view.
    if (
      previous &&
      line.id === book.active &&
      cmp(previous, t) <= 0 &&
      (!points.length || cmp(previous, points.at(-1)!.at) >= 0)
    ) {
      w = structuredClone(previous)
    }
    for (const p of w ? [] : points.reverse()) {
      try {
        w = await this.load(p)
        break
      } catch (err) {
        if (cmp(p.at, t) === 0) throw err
      }
    }
    check(w, '没有可验证的起始存档')
    let last = performance.now()
    async function progress() {
      control?.(w!.day)
      await new Promise((r) => setTimeout(r, 0))
      last = performance.now()
    }
    for (const command of log.filter((e) => cmp(e.after, w!) > 0)) {
      while (w.day < command.before.day) {
        advanceOneDay(w)
        if (performance.now() - last > 20) await progress()
      }
      w = applyCommand(w, command.changes, command.before)
    }
    while (w.day < t.day) {
      advanceOneDay(w)
      if (performance.now() - last > 20) await progress()
    }
    check(!cmp(w, t), '该日不存在这次修改')
    return w
  }
  async export(current: Book, w: World, scope: string) {
    const files = await this.exportParts(current, w, scope)
    check(files.length === 1, '请使用分卷导出')
    return files[0]!
  }
  async exportParts(current: Book, w: World, scope: string, budget?: number) {
    check(['state', 'branch', 'tree'].includes(scope), '未知导出范围')
    const book = structuredClone(current),
      l = lineOf(book),
      extra = new Map<string, Block>()
    if (scope !== 'tree') {
      const path = prefix(book, l, cmp(w, l.head) > 0 ? l.head : cursor(w))
      book.lines = [l]
      l.parent = ''
      l.points = scope === 'state' ? [] : path.points
      l.log = scope === 'state' ? [] : path.log
      if (scope === 'state') l.earliest = cursor(w)
      l.forkAt = l.earliest
      book.marks = book.marks.filter(
        (m) => m.branch === l.id && cmp(m.at, w) <= 0 && cmp(m.at, l.earliest) >= 0,
      )
    }
    if (scope !== 'tree' || cmp(w, l.head) >= 0) {
      const snap = snapshot(w, (r, b) => {
        if (!extra.has(r.sha256)) extra.set(r.sha256, pack(b))
      })
      attach(l, snap, 'export', '接力起点')
    }
    const ids = book.lines.flatMap((l) => l.points.flatMap((p) => p.snap.blocks.map((b) => b.sha256)))
    const all = await this.fetch(ids.filter((id) => !extra.has(id)))
    const data = canonical(book),
      step = 8 * 1024 * 1024
    let idx: Block
    if (data.length <= step) idx = pack(data)
    else {
      const pages: string[] = []
      for (let i = 0; i < data.length; i += step) {
        const b = pack(data.subarray(i, i + step))
        extra.set(b.id, b)
        pages.push(b.id)
      }
      idx = pack(canonical({ pages, digest: hash(data), length: data.length }))
    }
    extra.set(idx.id, idx)
    return volumes(
      {
        scope,
        title: book.title,
        startYear: book.startYear,
        earliest: l.earliest,
        head: l.head,
        indexBlock: idx.id,
      },
      [...all.values(), ...extra.values()],
      budget,
    )
  }
  inspect(bytes: Uint8Array | Uint8Array[]) {
    const { blocks, m } = openVolumes(bytes)
    check(['branch', 'state', 'tree'].includes(m.scope) && blocks.has(m.indexBlock), '没有可识别的文件索引')
    let index = parse(unpack(blocks.get(m.indexBlock)!))
    blocks.delete(m.indexBlock)
    if (index.pages) {
      check(Array.isArray(index.pages) && index.pages.length <= 256, '存档索引过大')
      let len = 0
      const data = concat(
        index.pages.map((id: string) => {
          const b = blocks.get(id)
          check(b && (len += b.rawBytes) <= 2 ** 31, '缺失索引分块')
          return unpack(b)
        }),
      )
      check(len === index.length && hash(data) === index.digest, '索引分块损坏')
      for (const id of index.pages) blocks.delete(id)
      index = parse(data)
    }
    const book: Book = index
    check(
      book.title === m.title && book.startYear === m.startYear && !cmp(lineOf(book).earliest, m.earliest),
      '索引与清单不一致',
    )
    check(
      book.engine === engine &&
        book.rulesHash === rulesHash &&
        book.lines.length > 0 &&
        new Set(book.lines.map((l) => l.id)).size === book.lines.length,
      '重复分支或版本不兼容',
    )
    const ids = new Map<string, string>(),
      roots = new Set<string>()
    let world!: World
    for (const l of book.lines) {
      check(
        typeof l.id === 'string' && l.id && typeof l.name === 'string' && typeof l.parent === 'string',
        '分支标识无效',
      )
      for (const t of [l.head, l.earliest, l.forkAt]) {
        integer(t.day)
        integer(t.seq)
      }
      if (l.parent)
        check(
          cmp(lineOf(book, l.parent).head, l.forkAt) >= 0 && cmp(l.forkAt, l.earliest) >= 0,
          '分叉日期无效',
        )
      ids.set(l.id, uid())
      const path = prefix(book, l)
      check(
        l.points.length &&
          path.points.some((p) => !cmp(p.at, l.earliest)) &&
          cmp(l.head, l.points.at(-1)!.at) === 0,
        '缺失快照',
      )
      let prev = l.forkAt
      for (const c of l.log) {
        integer(c.before.day)
        integer(c.before.seq)
        check(
          c.before.seq === (prev.day === c.before.day ? prev.seq : 0) &&
            Array.isArray(c.changes) &&
            c.changes.length > 0 &&
            c.changes.every((x: Row) => Object.hasOwn(ops, x.op)),
          '缺少外部命令',
        )
        check(
          cmp(c.before, prev) >= 0 &&
            c.before.day === c.after.day &&
            c.after.seq === c.before.seq + 1 &&
            cmp(c.after, l.head) <= 0,
          '非法命令顺序',
        )
        prev = c.after
      }
      for (const p of l.points) {
        check(
          !cmp(p.snap.cursor, p.at) && cmp(p.at, l.head) <= 0 && cmp(p.at, l.earliest) >= 0,
          '存档范围无效',
        )
        for (const b of p.snap.blocks) check(blocks.has(b.sha256), '快照引用缺失')
        const refHash = hash(canonical(p.snap))
        if (roots.has(refHash) && p !== l.points.at(-1)) continue
        const restored = decode(p.snap, (id) => blocks.get(id)!)
        check(
          !cmp(restored, p.at) &&
            restored.config.startYear === book.startYear &&
            restored.preset === book.preset,
          '快照游标或剧场无效',
        )
        config(restored.preset, inputs(restored.config))
        invariant(restored)
        for (const group of [restored.cities, restored.polities, restored.people, restored.regions])
          check(
            group.every((x, i) => x.id === i + 1),
            '重复或缺失实体',
          )
        for (const r of restored.auto) {
          const { when, do: actions, cooldown, limit } = r
          const { prev, ...condition } = when
          ruleShape({ when: condition, do: actions, cooldown, limit })
        }
        roots.add(refHash)
        if (l.id === book.active) world = restored
      }
    }
    check(world && cmp(world, m.head) === 0, '没有有效的主分支')
    book.id = uid()
    book.active = ids.get(book.active)!
    book.revision = 0
    for (const l of book.lines) {
      l.id = ids.get(l.id)!
      l.parent = ids.get(l.parent) || ''
      for (const p of l.points) p.id = uid()
    }
    for (const mark of book.marks) mark.branch = ids.get(mark.branch)
    return { book, world, blocks, scope: m.scope }
  }
}
