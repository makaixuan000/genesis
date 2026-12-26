import balance from '../../spec/balance.json'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { gzipSync, Gunzip } from 'fflate'
import { worlds, tech, economy, cursor, check, integer, type Cursor } from '../sim/config'
import type { World, Row } from '../sim/state'
import { safe } from '../sim/commands'

const encoder = new TextEncoder(),
  decoder = new TextDecoder('utf-8', { fatal: true })
export const engine = '1.0.0'
export const hash = (bytes: Uint8Array) => bytesToHex(sha256(bytes))
function sorted(v: any): any {
  if (typeof v === 'number') {
    check(Number.isFinite(v), '存档包含无效数值')
    return v || 0
  }
  if (typeof v === 'bigint') return String(v)
  if (typeof v === 'string') return v.normalize('NFC')
  if (!v || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map(sorted)
  const o: Row = Object.create(null)
  for (const k of Object.keys(v).sort()) if (v[k] !== undefined) o[k] = sorted(v[k])
  return o
}
export const canonical = (v: any) => encoder.encode(JSON.stringify(sorted(v)))
export const rulesHash = hash(canonical({ worlds, tech, economy, engine, balance }))
export interface Block {
  id: string
  codec: 'gzip' | 'raw'
  packedBytes: number
  rawBytes: number
  sha256: string
  data: Uint8Array
}
interface Reference {
  id: string
  type: string
  length: number
  sha256: string
}
export interface Snapshot {
  root: string
  cursor: Cursor
  blocks: Reference[]
}
const size = 8 * 1024 * 1024
export const concat = (list: Uint8Array[]) => {
  const all = new Uint8Array(list.reduce((n, b) => n + b.length, 0))
  let pos = 0
  for (const b of list) {
    all.set(b, pos)
    pos += b.length
  }
  return all
}
export function pack(data: Uint8Array): Block {
  const id = hash(data),
    z = data.length > 750 ? gzipSync(data, { level: 1, mtime: 0 }) : data
  check(data.length <= size, '单块过大')
  return {
    id,
    codec: z === data ? 'raw' : 'gzip',
    packedBytes: z.length,
    rawBytes: data.length,
    sha256: id,
    data: z,
  }
}
export function unpack(b: Block) {
  check(b && b.id === b.sha256 && b.packedBytes === b.data.length, '存档块缺失')
  integer(b.rawBytes, 1, size)
  let data = b.data
  if (b.codec === 'gzip') {
    const parts: Uint8Array[] = []
    let n = 0
    const gz = new Gunzip((chunk) => {
      n += chunk.length
      check(n <= b.rawBytes, '展开超限')
      parts.push(chunk)
    })
    for (let i = 0; i < data.length; i += 4096) gz.push(data.subarray(i, i + 4096), i + 4096 >= data.length)
    data = concat(parts)
  } else check(b.codec === 'raw', '未知压缩方式')
  check(data.length === b.rawBytes && hash(data) === b.id, '存档块校验失败')
  return data
}
const tables = [
  'regions',
  'cities',
  'polities',
  'people',
  'routes',
  'relations',
  'wars',
  'events',
  'years',
  'months',
  'cultures',
  'faiths',
]
const types: Row = {
  Uint8Array,
  Uint16Array,
  Uint32Array,
  Int8Array,
  Int16Array,
  Int32Array,
  Float64Array,
  Float32Array,
}
export function snapshot(w: World, add?: (ref: Reference, bytes: Uint8Array) => void) {
  const blocks: Reference[] = []
  function put(id: string, bytes: Uint8Array, type = 'json') {
    for (let i = 0; i < bytes.length; i += size) {
      const data = bytes.subarray(i, i + size)
      const ref = {
        id: id + '#' + String(i / size).padStart(6, '0'),
        type,
        length: data.length,
        sha256: hash(data),
      }
      add?.(ref, data)
      blocks.push(ref)
    }
  }
  const base: Row = { ...w, map: {} }
  for (const k of tables) {
    const a = base[k] as Row[]
    delete base[k]
    const step = k === 'years' ? 10 : k === 'cities' ? 64 : 256
    for (let i = 0; i < a.length; i += step)
      put(k + '/' + String(i).padStart(10, '0'), canonical(a.slice(i, i + step)))
  }
  for (const [k, v] of Object.entries(w.map)) {
    if (ArrayBuffer.isView(v))
      put('map/' + k, new Uint8Array(v.buffer, v.byteOffset, v.byteLength), v.constructor.name)
    else base.map[k] = v
  }
  put('base', canonical(base))
  blocks.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const meta = { cursor: cursor(w), blocks }
  return {
    ...meta,
    root: hash(
      canonical({
        engine,
        rulesHash,
        ...meta,
        blocks: blocks.filter((b) => !b.id.startsWith('events/') && !b.id.startsWith('years/')),
      }),
    ),
  }
}
export const canonicalState = (w: World) => snapshot(w).root
export function parse(data: Uint8Array) {
  const obj = JSON.parse(decoder.decode(data))
  safe(obj)
  return obj
}
export function decode(s: Snapshot, get: (id: string) => Block) {
  const parts = new Map<string, Uint8Array[]>(),
    formats: Row = {}
  for (const b of s.blocks) {
    const name = b.id.split('#')[0]!,
      bytes = unpack(get(b.sha256))
    check(b.length === bytes.length)
    if (!parts.has(name)) parts.set(name, [])
    parts.get(name)!.push(bytes)
    formats[name] = b.type
  }
  const w: World = parse(concat(parts.get('base')!))
  for (const k of tables) w[k] = []
  for (const [k, v] of parts) {
    const [table, key] = k.split('/')
    if (table === 'base') continue
    const raw = concat(v)
    if (table === 'map') {
      check(
        Object.hasOwn(types, formats[k]) &&
          key &&
          /^[a-zA-Z0-9_]+$/.test(key) &&
          !['__proto__', 'constructor', 'prototype'].includes(key),
      )
      w.map[key] = new types[formats[k]](raw.buffer)
    } else {
      check(tables.includes(table!))
      for (const item of parse(raw)) w[table!].push(item)
    }
  }
  check(canonicalState(w) === s.root, '状态摘要不一致')
  return w
}
const magic = Uint8Array.of(67, 73, 86, 83, 73, 77, 1, 0)
export function envelope(meta: Row, blocks: Block[]) {
  const manifest = canonical({
    ...meta,
    schema: 1,
    engine,
    rulesHash,
    randomVersion: 1,
    blocks: blocks.map(({ data, ...b }) => b),
  })
  check(
    manifest.length <= size &&
      blocks.reduce((n, b) => n + b.rawBytes, 0) <= 2 ** 31 &&
      blocks.reduce((n, b) => n + b.packedBytes, 44 + manifest.length) <= 512 * 1024 * 1024,
    '文件过大，请导出单支或精简副本',
  )
  const head = new Uint8Array(44)
  head.set(magic)
  new DataView(head.buffer).setUint32(8, manifest.length, true)
  head.set(sha256(manifest), 12)
  return concat([head, manifest, ...blocks.map((b) => b.data)])
}
export function openEnvelope(data: Uint8Array) {
  check(
    data.length >= 44 && data.length <= 512 * 1024 * 1024 && magic.every((v, i) => v === data[i]),
    '无法识别的 CIVSIM 文件',
  )
  const n = new DataView(data.buffer, data.byteOffset).getUint32(8, true),
    json = data.subarray(44, 44 + n)
  check(n <= size && n === json.length && hash(json) === bytesToHex(data.subarray(12, 44)), '清单损坏或过大')
  const m = parse(json)
  check(
    m.schema === 1 && m.engine === engine && m.rulesHash === rulesHash && m.randomVersion === 1,
    '此版本无法重放该历史，请保留原文件',
  )
  const blocks = new Map<string, Block>()
  let pos = 44 + n,
    total = 0
  for (const b of m.blocks) {
    integer(b.packedBytes, 1, size + 65536)
    total += integer(b.rawBytes, 1, size)
    check(!blocks.has(b.id) && total <= 2 ** 31 && pos + b.packedBytes <= data.length, '重复块或长度超限')
    const block = { ...b, data: data.subarray(pos, pos + b.packedBytes) }
    unpack(block)
    blocks.set(b.id, block)
    pos += b.packedBytes
  }
  check(pos === data.length, '不合法的文件尾')
  return { m, blocks }
}

// Keep each block intact so any combination of files can be verified before publishing a world.
export function volumes(meta: Row, blocks: Block[], budget = 503 * 1024 * 1024) {
  const groups: Block[][] = [[]]
  let current = groups[0]!,
    used = 0,
    total = 0
  for (const b of blocks) {
    total += b.rawBytes
    check(total <= 2 ** 31, '展开后超过 2 GiB，请改选本支或仅当前状态')
    if (current.length && (used + b.packedBytes > budget || current.length >= 16000)) {
      current = []
      groups.push(current)
      used = 0
    }
    current.push(b)
    used += b.packedBytes
  }
  if (groups.length === 1) return [envelope(meta, blocks)]
  const setId = crypto.randomUUID(),
    indexHash = hash(canonical(blocks.map((b) => b.id)))
  return groups.map((g, i) => envelope({ ...meta, setId, part: i + 1, count: groups.length, indexHash }, g))
}
export function openVolumes(input: Uint8Array | Uint8Array[]) {
  const files = Array.isArray(input) ? input : [input]
  check(files.length > 0 && files.length <= 512, '请选择一套完整的存档')
  const blocks = new Map<string, Block>(),
    order: string[][] = []
  let m: Row | undefined,
    bytes = 0
  for (const file of files) {
    const one = openEnvelope(file),
      v = one.m
    if (!m) m = v
    if (v.part == null && v.count == null) {
      check(files.length === 1, '请一次只导入一个世界')
      return one
    }
    check(
      v.count === files.length &&
        v.setId &&
        v.setId === m!.setId &&
        v.indexHash === m!.indexHash &&
        v.indexBlock === m!.indexBlock,
      '分卷不全或来自不同的世界',
    )
    const i = integer(v.part, 1, files.length) - 1
    check(!order[i], '分卷重复')
    order[i] = [...one.blocks.keys()]
    for (const [id, b] of one.blocks) {
      bytes += b.rawBytes
      check(!blocks.has(id) && bytes <= 2 ** 31, '重复块或总展开超限')
      blocks.set(id, b)
    }
  }
  check(m && hash(canonical(order.flat())) === m.indexHash, '分卷总索引校验失败')
  return { m, blocks }
}
