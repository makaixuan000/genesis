import { create } from 'zustand'
import type { Row, World } from './sim/state'
import type { Book } from './archive/library'
import type { Cursor } from './sim/config'
type State = {
  w?: World
  book?: Book
  books: Book[]
  running: boolean
  actual: number
  reason: string
  history: boolean
  readOnly: boolean
  temporary: boolean
  saving: string
  head: Cursor
  progress: Row
  toast: string
  error: string
  busy: string
  panel: string
}
export const useSim = create<State>(() => ({
  books: [],
  running: false,
  actual: 0,
  history: false,
  readOnly: false,
  temporary: false,
  saving: '',
  head: { day: 0, seq: 0 },
  progress: {},
  toast: '',
  error: '',
  busy: '',
  reason: '',
  panel: '',
}))
export const set = useSim.setState,
  get = useSim.getState
export const storageKey = 'genesis:' + location.pathname + ':'
export function pref(k: string, def: any) {
  try {
    return JSON.parse(localStorage.getItem(storageKey + k) ?? 'null') ?? def
  } catch {
    return def
  }
}
export function remember(k: string, v: any) {
  try {
    localStorage.setItem(storageKey + k, JSON.stringify(v))
  } catch {}
}
let timer = 0
export const toast = (message: string) => {
  set({ toast: message })
  clearTimeout(timer)
  timer = window.setTimeout(() => set({ toast: '' }), 3800)
}
export const report = (e: any) => {
  const msg = String(e?.message || e)
  if (!msg.includes('取消'))
    set({
      error:
        (
          {
            INSUFFICIENT_FUNDS: '国库余额不足',
            NO_PORT: '此处没有可用港口',
            STALE_CURSOR: '世界已前进，请重新预览',
            QuotaExceededError: '本机空间不足，请立即导出存档',
          } as Row
        )[msg] || msg,
    })
}
let sequence = 0,
  session = crypto.randomUUID(),
  worker: Worker,
  preview: Worker | undefined
const pending = new Map<number, Row>()
let frameRevision = -1
function nextSession() {
  pending.forEach((t) => t.reject(Error('切换历史，已取消原请求')))
  pending.clear()
  session = crypto.randomUUID()
  frameRevision = -1
}
function setup() {
  worker = new Worker(new URL('./world.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data: r }) => {
    if (r.session !== session) return
    if (r.kind === 'FRAME') {
      if (r.rev <= frameRevision) return
      frameRevision = r.rev
      const prev = get().w
      if (!r.full && prev) {
        r.world.map = prev.map
      }
      set({
        w: r.world,
        book: r.book,
        reason: r.reason,
        actual: r.actual,
        history: r.history,
        running: r.running,
        head: r.head,
        readOnly: r.readOnly,
        temporary: r.temporary,
      })
    } else if (r.kind === 'SAVING') set({ saving: '正在保存' })
    else if (r.kind === 'SAVE_OK') set({ saving: '' })
    else if (r.kind === 'SAVE_ERROR') set({ saving: '保存失败' })
    else if (r.kind === 'PROGRESS') set({ progress: r.progress })
    else {
      const task = pending.get(r.req)
      pending.delete(r.req)
      if (!task) {
        if (r.kind === 'ERROR') report(r.detail)
        return
      }
      if (r.kind === 'ERROR') task.reject(Error(r.detail))
      else task.resolve(r.result)
    }
  }
  worker.onerror = (e) => {
    for (const task of pending.values()) task.reject(Error(e.message || '引擎加载失败'))
    pending.clear()
    report('引擎加载失败，请刷新重试。' + e.message)
  }
}
setup()
export async function send(kind: string, payload: Row = {}): Promise<any> {
  if (['NEW', 'OPEN', 'FORK', 'ACCEPT', 'RETURN'].includes(kind)) nextSession()
  const req = ++sequence
  return new Promise((resolve, reject) => {
    pending.set(req, { resolve, reject, kind })
    worker.postMessage({ ...payload, v: 1, req, kind, session, branch: get().book?.active || '' })
  })
}
export const fire = (kind: string, payload: Row = {}) => void send(kind, payload).catch(report)
export function cancel() {
  worker.postMessage({ kind: 'CANCEL', v: 1, targetReq: sequence })
  if (get().busy === '创世') {
    worker.terminate()
    nextSession()
    setup()
  }
}
let lastAction = 0
export async function action(label: string, fn: () => Promise<any>) {
  if (get().busy) {
    if (label !== '重建历史' || get().busy !== label) return
    cancel()
  }
  const generation = ++lastAction
  set({ busy: label, error: '', progress: {} })
  try {
    await fn()
  } catch (e) {
    if (generation === lastAction) report(e)
  } finally {
    if (generation === lastAction) set({ busy: '' })
  }
}
export const panel = (panel: string) => set({ panel })
export function generatePreview(config: Row, change: (w?: World, err?: string) => void) {
  preview?.terminate()
  const a = (preview = new Worker(new URL('./world.worker.ts', import.meta.url), { type: 'module' }))
  a.onmessage = ({ data }) => {
    if (data.kind === 'ACK' || data.kind === 'ERROR') {
      change(data.result, data.detail)
      a.terminate()
    }
  }
  a.onerror = (e) => change(undefined, e.message)
  a.postMessage({ kind: 'GENERATE', v: 1, req: 1, session: 'preview', config })
  return () => a.terminate()
}
export async function list() {
  set({ books: await send('LIST') })
}
export async function start(kind: string, params: Row = {}, target = '') {
  await action(kind === 'NEW' ? '创世' : '恢复世界', async () => {
    preview?.terminate()
    await send(kind, params)
    set({ panel: target, saving: '' })
    if (location.hash) history.replaceState(null, '', location.pathname)
  })
}
export const download = (name: string, body: BlobPart, type = 'application/octet-stream') => {
  const a = document.createElement('a'),
    url = URL.createObjectURL(new Blob([body], { type }))
  a.href = url
  a.download = name.replace(/[\\/:*?"<>|]/g, '_')
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 12000)
}
export const num = (n: number | null | undefined, precision = 1) =>
  n == null || !Number.isFinite(n) ? '—' : n.toLocaleString('zh-CN', { maximumFractionDigits: precision })
export const pct = (v: number) => (v == null ? '—' : num(v * 100) + '%')
export const at = (d: number, s = 0) => '第 ' + d + ' 日' + (s ? ' · 修改 ' + s : '')
export const line = (book: Book) => book.lines.find((l) => l.id === book.active)!
export const build = String(import.meta.env.BUILD_ID || 'dev')
export const title = (e: Row) => eventText[e.type] || '历史记录'
export const eventText: Row = {
  state: '建立国家',
  merge: '合并',
  split: '分裂',
  collapse: '消亡',
  capital: '迁都',
  regime: '制度变更',
  election: '选举',
  crisis: '政治危机',
  protest: '抗议',
  autonomy: '自治',
  tech: '技术突破',
  spread: '知识传入',
  orbit: '首次入轨',
  voyage: '深空远航',
  pact: '条约',
  tension: '动员',
  war: '宣战',
  battle: '交战',
  occupation: '占领',
  peace: '停战',
  faith: '信仰',
  culture: '文化变迁',
  appointment: '任职',
  succession: '继任',
  death: '逝世',
  drought: '干旱',
  flood: '洪灾',
  fire: '山火',
  seaLevel: '海面变动',
  seaWarning: '海侵警告',
  routeBlocked: '商路中断',
  seaTrade: '海运通商',
  famine: '饥荒',
  relief: '饥荒解除',
  default: '违约',
  migration: '迁徙',
  currency: '货币配发',
  colony: '拓殖',
  upgrade: '聚落升格',
  downgrade: '聚落衰退',
  ruins: '遗址',
  extinction: '全球灭绝',
  expired: '干预到期',
  command: '玩家干预',
  automatic: '自动规则',
  skipped: '规则跳过',
  mark: '年鉴标记',
}
export const layerNames: Row = {
  terrain: '自然地貌',
  political: '政治版图',
  population: '人口密度',
  economy: '经济产出',
  military: '军事',
  trade: '贸易',
  technology: '科技进程',
  culture: '文化',
  faith: '信仰',
  happiness: '幸福',
  climate: '气候',
  diplomacy: '外交',
  food: '口粮储备',
}
export const labels: Row = {
  seed: '创世种子',
  meanTemp: '均温 °C',
  landmasses: '主大陆',
  ocean: '海洋占比',
  resourceScale: '资源储量',
  researchRate: '研究速率',
  aggression: '战争倾向',
  disasters: '灾害频率',
  fertilityScale: '生育倍率',
  lifespan: '寿命上限',
  diffusion: '技术扩散',
  renewal: '资源再生',
  initialPeople: '初始人口',
  founders: '初始势力',
  warAllowed: '允许战争',
  taxRate: '税率',
  educationShare: '教育',
  militaryShare: '军费',
  infrastructureShare: '基建',
  tariffRate: '进口税',
  welfareShare: '福利',
  ubiShare: '福利中全民份额',
  tradeOpen: '允许贸易',
  corruption: '腐败',
  tolerance: '包容度',
  ownership: '所有制',
  automationCap: '自动化上限',
  stance: '外交立场',
  intellect: '智力',
  military: '军事',
  administration: '行政',
  diplomacy: '外交',
  ambition: '野心',
  integrity: '操守',
}
