import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ChartNoAxesCombined,
  Download,
  FlaskConical,
  GitBranch,
  Pause,
  Play,
  RotateCcw,
  X,
} from 'lucide-react'
import type { World, Row } from '../sim/state'
import type { Book } from '../archive/library'
import { templates, defaultMeasures, indicators, compare, divergence, csvText } from '../sim/experimentData'
import { date } from '../sim/config'
import { download, line, at, num, useSim } from '../store'
import Chart from './Chart'
import './experiments.css'

type Props = {
  w: World
  book: Book
  send: (kind: string, payload?: Row) => Promise<any>
  progress: Row
  cancel: () => void
  close: () => void
}
type Params = {
  kind: number
  target: number
  days: number
  batch: boolean
  count: number
  variants: number
  start: number
  custom?: Row[][]
  ubi?: boolean
}
type Plan = {
  params: Params
  rows: Row[]
  state: string
  measure: string
  ms: number
  id: string
  name: string
}
const info = [
  '改变所选聚落上游的雨量，维持 720 日。对比下游粮仓、消费与迁徙。',
  '控制组保持港口原状。变体关闭港口 360 日，陆路仍可运输。海峡剧场建议在第 30 日分叉。',
  '在变体中立即停战并禁止再宣战，追踪战亡、军费与人口。',
  '将当地政体教育预算提高 5 个百分点，锁定至实验结束。储备不足时会停止该组。',
  '锁定自动化收益的归属，比较岗位替代、消费与收入分布。可改为仅调整福利中的全民份额。',
  '将当地在任领袖的行政能力增加 1 点，满分则减 1 点。追踪第一次政策分歧。',
  '每个变体提交一批指令。输入 JSON 数组，每项对应一个变体，控制组保持不变。',
]
const sample =
  '[\n  [{"op":"world","set":{"warAllowed":false}}],\n  [{"op":"world","set":{"aggression":0.8}}]\n]'
const groupName = (index: number, p: Params) => {
  if (!index) return 'A · 基线'
  const label =
    p.kind === 0
      ? ['雨量 25%', '雨量 50%', '雨量 75%'][index - 1]
      : p.kind === 4
        ? (p.ubi ? ['全民份额 0%', '全民份额 50%', '全民份额 100%'] : ['共有', '公有', '私有'])[index - 1]
        : p.kind === 1
          ? '封港一年'
          : p.kind === 2
            ? '停止战争'
            : p.kind === 3
              ? '提高教育'
              : p.kind === 5
                ? '行政变动'
                : '变体 ' + index
  return 'BCD'[index - 1] + ' · ' + label
}
const keyOf = (seed: number, group: number) => seed + '/' + group
const errorLabel = (text: string) =>
  String(text)
    .replace(/^Error:\s*/, '')
    .replace('NO_PORT', '目标没有港口')
    .replace('INSUFFICIENT_FUNDS', '国库余额不足')
const validInt = (v: number, max: number, min = 1) => Number.isSafeInteger(v) && v >= min && v <= max
const format = (n: number | null | undefined, prefix = false) =>
  n == null ? '—' : (prefix && n > 0 ? '+' : '') + num(n, 5)
const samples = (p: Params) => p.count * (p.variants + 1)
function openStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('genesis/experiments/v1/' + new URL('.', location.href).pathname, 1)
    req.onupgradeneeded = () => req.result.createObjectStore('runs', { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
async function storePlan(id: string, plan?: Plan): Promise<Plan | undefined> {
  const db = await openStore()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('runs', plan ? 'readwrite' : 'readonly')
    const store = tx.objectStore('runs'),
      req = plan ? store.put(plan) : store.get(id)
    tx.oncomplete = () => {
      db.close()
      resolve(plan || req.result)
    }
    tx.onabort = () => {
      db.close()
      reject(tx.error)
    }
  })
}
function MetricPicker({ value, change }: { value: string; change: (v: string) => void }) {
  return (
    <select aria-label="观察指标" value={value} onChange={(e) => change(e.target.value)}>
      {Object.entries(indicators).map(([k, label]) => (
        <option key={k} value={k}>
          {label}
        </option>
      ))}
    </select>
  )
}
function Results({
  plan,
  seed,
  setSeed,
  keep,
  disabled,
  measure,
  editMeasure,
  kept,
}: {
  plan: Plan
  seed: number
  setSeed: (s: number) => void
  keep: (r: Row) => void
  disabled: boolean
  measure: string
  editMeasure: (v: string) => void
  kept: Set<number>
}) {
  const { rows, params: p } = plan
  const seeds = Array.from(new Set(rows.map((r) => r.seed as number)))
  const chosen = seeds.includes(seed) ? seed : seeds[0]!
  const pair = rows.filter((r) => r.seed === chosen).sort((a, b) => a.group - b.group)
  const reference = pair.find((r) => r.group === 0)
  const series = useMemo(
    () =>
      rows
        .filter((r) => !r.error && r.seed === chosen && r.curve)
        .sort((a, b) => a.group - b.group)
        .map((r) => ({
          name: groupName(r.group, p),
          points: r.curve.map((v: Row) => [v.day, v[measure] ?? null]) as [number, number | null][],
        })),
    [rows, p, chosen, measure],
  )
  const stats = Array.from({ length: p.variants }, (_, i) => ({
    group: i + 1,
    ...compare(rows, i + 1, measure),
  }))
  const errorRows = rows.filter((r) => r.error)
  const completed = rows.filter((r) => r.root && !r.error)
  if (!rows.length) return null
  return (
    <div className="ex-results">
      <div className="ex-cluster">
        <h3>配对结果</h3>
        {seeds.length > 1 && (
          <select aria-label="查看种子" value={chosen} onChange={(e) => setSeed(+e.target.value)}>
            {seeds.map((k) => (
              <option key={k} value={k}>
                种子 {k}
              </option>
            ))}
          </select>
        )}
        <MetricPicker value={measure} change={editMeasure} />
      </div>
      <div className="ex-cluster ex-captions">
        <span>{completed.length} 局已完成</span>
        <span>{errorRows.length} 局失败</span>
        {reference?.last && (
          <span>
            第 {reference.start} 至 {reference.last.day} 日
          </span>
        )}
      </div>
      {series.some((s) => s.points.some(([, v]) => v != null)) ? (
        <Chart series={series} />
      ) : (
        <p className="muted">尚无该项观测值。可能未到首个结算日，或目标已不存在。</p>
      )}
      <div className="ex-table">
        <table>
          <thead>
            <tr>
              <th>种子 {chosen}</th>
              <th>期末值</th>
              <th>与基线差值</th>
              <th>相对变化</th>
            </tr>
          </thead>
          <tbody>
            {pair.map((r) => {
              const v = r.last?.[measure],
                a = reference?.last?.[measure]
              const diff = a == null || v == null || r.error || reference?.error ? null : v - a
              return (
                <tr key={r.group}>
                  <th>{groupName(r.group, p)}</th>
                  <td title={String(v ?? '无值')}>{r.error ? '失败' : format(v)}</td>
                  <td className="gold">{r.group ? format(diff, true) : '—'}</td>
                  <td>
                    {r.group && diff != null && a ? format((100 * diff) / Math.abs(a), true) + '%' : '—'}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {p.kind === 5 &&
        reference &&
        pair
          .filter((r) => r.group && !r.error && !reference.error)
          .map((r) => {
            const d = divergence(reference, r)
            return (
              <p key={r.group}>
                {d == null
                  ? '两组的季度政策在观察期内没有分歧。'
                  : '第 ' + d + ' 日，两组首次作出不同的政策选择。'}
              </p>
            )
          })}
      <div className="ex-table">
        <table>
          <thead>
            <tr>
              <th>全部种子</th>
              <th>有效配对</th>
              <th>均值</th>
              <th>中位数</th>
              <th>P10</th>
              <th>P90</th>
            </tr>
          </thead>
          <tbody>
            {stats.map((r) => (
              <tr key={r.group}>
                <th>{groupName(r.group, p)}</th>
                <td>{r.count}</td>
                <td>{format(r.mean, true)}</td>
                <td>{format(r.median, true)}</td>
                <td>{format(r.p10, true)}</td>
                <td>{format(r.p90, true)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">
        按同种子的变体减基线，再汇总期末差值。基线为零时省略相对变化，缺失值与失败样本不参与统计。
      </p>
      {errorRows.length > 0 && (
        <details open className="ex-fail">
          <summary>失败样本 · {errorRows.length} 局</summary>
          {errorRows.map((r) => (
            <p key={keyOf(r.seed, r.group)} className="warn">
              {r.seed}　{groupName(r.group, p)}　{errorLabel(r.error)}
            </p>
          ))}
        </details>
      )}
      <details>
        <summary>逐对结果与起点摘要</summary>
        <div className="ex-list">
          {seeds.map((k) => {
            const records = rows.filter((r) => r.seed === k)
            const ref = records.find((r) => r.group === 0)
            return (
              <article key={k}>
                <button className="link" onClick={() => setSeed(k)}>
                  种子 {k}
                </button>
                {records
                  .sort((a, b) => a.group - b.group)
                  .map((r) => (
                    <div key={r.group} title={r.root}>
                      {groupName(r.group, p)}　{r.error ? '失败' : format(r.last?.[measure])}
                      {!!r.group &&
                        ref?.last?.[measure] != null &&
                        r.last?.[measure] != null &&
                        '　差 ' + format(r.last[measure] - ref.last[measure], true)}
                    </div>
                  ))}
                <small className="muted">{ref?.initial || '起点不可用'}</small>
              </article>
            )
          })}
        </div>
      </details>
      {!p.batch && completed.length > 0 && (
        <section className="ex-keep">
          <h3>从结果继续演化</h3>
          <p className="muted">保留独立时间线，当前线停在原处。重开后需从固定起点重新计算所选结果。</p>
          <div className="ex-cluster">
            {pair
              .filter((r) => r.root && !r.error)
              .map((r) => (
                <button key={r.group} disabled={disabled || kept.has(r.group)} onClick={() => keep(r)}>
                  <GitBranch size={15} />
                  {kept.has(r.group) ? '已保留 ' : '保留为分支 · '}
                  {groupName(r.group, p)}
                </button>
              ))}
          </div>
        </section>
      )}
      <div className="ex-cluster">
        <button
          onClick={() =>
            download(plan.name + '-配对结果.csv', csvText(rows, p, plan.name), 'text/csv;charset=utf-8')
          }
        >
          <Download size={16} />
          导出 CSV
        </button>
        <button
          onClick={() =>
            download(
              plan.name + '-实验记录.json',
              JSON.stringify({ name: plan.name, params: p, rows }),
              'application/json',
            )
          }
        >
          <Download size={16} />
          实验记录 JSON
        </button>
      </div>
    </div>
  )
}
export default function Experiments({ w, book, send, progress, cancel, close }: Props) {
  const startKind = w.preset === 'river' ? 0 : w.preset === 'strait' ? 1 : w.preset === 'machine' ? 4 : 2
  const [kind, choose] = useState(startKind),
    [target, select] = useState(w.cities.find((c) => c.n > 0)?.id || 1)
  const [measure, editMeasure] = useState<string>(defaultMeasures[startKind]!)
  const [days, setDays] = useState(startKind === 0 ? 720 : startKind === 1 ? 360 : 3600)
  const [batch, configure] = useState(false),
    [count, setCount] = useState(3),
    [start, setStart] = useState(startKind === 1 ? 30 : w.day)
  const [variants, setVariants] = useState(startKind === 4 ? 3 : 1),
    [ubi, setUbi] = useState(false)
  const [custom, changeCustom] = useState(sample)
  const [running, setRunning] = useState(false),
    [message, setMessage] = useState(''),
    [failure, err] = useState('')
  const [seed, setSeed] = useState(w.seed),
    [plan, setPlan] = useState<Plan>(),
    [prior, showPrior] = useState<Plan>()
  const [kept, markKept] = useState(new Set<number>()),
    [saving, setSaving] = useState(false)
  const [storage, setStorage] = useState('')
  const action = useRef<string>(''),
    ctl = useRef(false),
    cached = useRef(new Set<number>())
  const key = [book.id, book.active, w.day, w.seq, book.engine, book.rulesHash].join('/')
  const chosen = w.cities[target - 1],
    polity = chosen && w.polities[chosen.polity - 1]
  const headline = book.title + ' · ' + line(book).name
  const total = (batch ? count : 1) * (variants + 1)
  const store = (state: Plan) =>
    storePlan(key, state).catch(() => setStorage('当前无法保存实验进度，请在关闭前导出结果。'))
  const readonly = useSim((v) => v.readOnly)
  useEffect(() => {
    let ignore = false
    storePlan(key)
      .then((value) => {
        if (value && !ignore && !ctl.current) showPrior(value)
      })
      .catch(() => setStorage('当前无法保存断点，仍可在本页运行和导出。'))
    return () => {
      ignore = true
      if (ctl.current) {
        action.current = '已暂停'
        cancel()
      }
    }
  }, [key])
  function template(i: number) {
    choose(i)
    editMeasure(defaultMeasures[i]!)
    setVariants(i === 4 ? 3 : i === 6 ? 2 : 1)
    setDays(i === 0 ? 720 : i === 1 ? 360 : 3600)
    setStart(i === 1 ? 30 : w.day)
    err('')
    if (i === 1 && !chosen?.port) select(w.cities.find((c) => c.port && c.n)?.id || target)
  }
  function validate(): Params {
    if (!validInt(days, 3600000)) throw Error('请填 1 至 3600000 个完整日。')
    if (batch && (!validInt(count, 100) || !validInt(start, 3600000, 0)))
      throw Error('配对样本为 1 至 100 个种子，干预日应在第 0 至 3600000 日之间。')
    if (!chosen?.n || !polity) throw Error('请先选择有居民的聚落。')
    if (!batch && kind === 1 && !chosen.port) throw Error('请选择有港口的聚落。')
    if (
      kind === 3 &&
      !batch &&
      ['welfareShare', 'educationShare', 'militaryShare', 'infrastructureShare'].reduce(
        (a, k) => a + polity.policy[k],
        0.05,
      ) >
        1 + 1e-9
    )
      throw Error('此政体没有足够的预算储备，无法增加 5 个百分点。')
    const p: Params = {
      kind,
      target,
      days,
      batch,
      variants,
      start: batch ? start : w.day,
      count: batch ? count : 1,
    }
    if (kind === 4 && ubi) p.ubi = true
    if (kind === 6) {
      const values = JSON.parse(custom)
      if (
        !Array.isArray(values) ||
        !validInt(values.length, 3) ||
        !values.every(
          (a) => Array.isArray(a) && a.length <= 64 && a.every((c) => c && typeof c.op === 'string'),
        )
      )
        throw Error('请输入 1 至 3 组指令，每组不超过 64 条。')
      p.custom = values
      p.variants = values.length
    }
    return p
  }
  async function execute(mode: 'start' | 'time' | 'continue' | 'retry') {
    if (ctl.current) return
    setMessage('')
    err('')
    try {
      const resume = mode === 'continue' || mode === 'retry'
      const p = resume && plan ? plan.params : validate()
      const timing = mode === 'time'
      const params = timing ? { ...p, count: 1, variants: 1 } : p
      const priorRows = resume && plan ? plan.rows.filter((r) => !r.error) : []
      const record: Plan = {
        id: key,
        params,
        rows: priorRows.slice(),
        state: '运行中',
        ms: resume && plan ? plan.ms : 0,
        measure,
        name: headline + ' · ' + templates[params.kind],
      }
      const base = performance.now()
      ctl.current = true
      action.current = ''
      setRunning(true)
      markKept(new Set())
      cached.current.clear()
      showPrior(undefined)
      setPlan(record)
      const table = new Map(priorRows.map((r) => [keyOf(r.seed, r.group), r]))
      let lastSave = base
      const snapshot = (state = '运行中'): Plan => ({
        ...record,
        state,
        rows: [...table.values()],
        ms: record.ms + performance.now() - base,
      })
      const track = useSim.subscribe((now, prev) => {
        if (prev.progress === now.progress || !now.progress.record) return
        const r = now.progress.record
        table.set(keyOf(r.seed, r.group), r)
        if (!r.error) cached.current.add(r.group)
        const latest = snapshot()
        setPlan(latest)
        if (performance.now() - lastSave > 2500) {
          lastSave = performance.now()
          void store({ ...latest, state: '已暂停' })
        }
      })
      try {
        const rows: Row[] = await send('TEST', { params: { ...params, rows: priorRows } })
        const final = { ...snapshot(), rows, state: rows.some((r) => r.error) ? '有失败样本' : '已结束' }
        setPlan(final)
        if (timing)
          setMessage(
            '前两局共用 ' +
              num(final.ms / 1000, 2) +
              ' 秒。按此速度，全组约需 ' +
              num(((final.ms / 1000) * samples(p)) / 2, 1) +
              ' 秒。',
          )
        await store(final)
      } catch (e) {
        const final = snapshot(action.current || '运行失败')
        setPlan(final)
        await store(final)
        if (!action.current) err(errorLabel(String(e)))
      } finally {
        track()
      }
    } catch (e) {
      setSetup(true)
      err(errorLabel(String(e)))
    } finally {
      ctl.current = false
      setRunning(false)
    }
  }
  function interrupt(status: string) {
    action.current = status
    cancel()
    setMessage('正在结束当前副本。已完成样本会保留。')
  }
  async function keep(row: Row) {
    if (!plan || running || saving) return
    err('')
    setMessage('')
    setSaving(true)
    try {
      if (!cached.current.has(row.group)) {
        const rest = plan.rows.filter((r) => r.group !== row.group)
        const again: Row[] = await send('TEST', { params: { ...plan.params, rows: rest } })
        const actual = again.find((r) => r.group === row.group)
        if (actual?.root !== row.root) throw Error('重算摘要不同，已终止保存。')
        cached.current = new Set([row.group])
      }
      await send('KEEP', {
        group: row.group,
        name: templates[plan.params.kind] + ' · ' + groupName(row.group, plan.params),
      })
      markKept(new Set([...kept, row.group]))
      setMessage('已保存独立分支，可在时间线中查看。')
    } catch (e) {
      err(errorLabel(String(e)))
    } finally {
      setSaving(false)
    }
  }
  const allocated = plan ? samples(plan.params) : 0,
    finished = plan?.rows.length || 0
  const incoming = running && progress?.total && progress.group != null
  const size = (total * (Math.min(batch ? 180 : 600, Math.ceil(days / 30)) + 2) * 1250) / 1048576
  const [setup, setSetup] = useState(true)
  const showEditor = (setup && !running) || !plan
  return (
    <div className="experiments">
      <div className="ex-cluster ex-intro">
        <span>{headline}</span>
        <span className="muted">
          {date(book.startYear, w.day)} · {at(w.day, w.seq)}
        </span>
      </div>
      {storage && <p className="warn">{storage}</p>}
      {prior && !plan && (
        <div className="ex-resume">
          <span>
            上次实验 · {templates[prior.params.kind]}，完成 {prior.rows.length} / {samples(prior.params)} 局
          </span>
          <button
            onClick={() => {
              setPlan(prior)
              editMeasure(prior.measure)
              setSetup(false)
              showPrior(undefined)
            }}
          >
            查看与续跑
          </button>
        </div>
      )}
      {showEditor && (
        <div className="ex-builder">
          <nav aria-label="实验模板">
            {templates.map((name, i) => (
              <button
                className={i === kind ? 'ex-choice' : ''}
                aria-pressed={i === kind}
                key={name}
                onClick={() => template(i)}
              >
                <span>{String(i + 1).padStart(2, '0')}</span>
                {name}
              </button>
            ))}
          </nav>
          <section className="ex-setup">
            <h3>{templates[kind]}</h3>
            <p>{info[kind]}</p>
            <div className="ex-fields">
              <label>
                观察地点
                <select value={target} onChange={(e) => select(+e.target.value)}>
                  {w.cities
                    .filter((c) => c.n)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} · {w.polities[c.polity - 1]?.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                观察指标
                <MetricPicker value={measure} change={editMeasure} />
              </label>
              {kind === 0 && (
                <label>
                  少雨变体
                  <select value={variants} onChange={(e) => setVariants(+e.target.value)}>
                    <option value={1}>雨量 25%</option>
                    <option value={2}>25%、50%</option>
                    <option value={3}>25%、50%、75%</option>
                  </select>
                </label>
              )}
              {kind === 4 && (
                <label>
                  对照变量
                  <select
                    value={ubi ? 'ubi' : 'ownership'}
                    onChange={(e) => setUbi(e.target.value === 'ubi')}
                  >
                    <option value="ownership">共有、公有、私有</option>
                    <option value="ubi">全民份额 0%、50%、100%</option>
                  </select>
                </label>
              )}
              <label>
                样本来源
                <select
                  value={batch ? 'batch' : 'fixed'}
                  onChange={(e) => configure(e.target.value === 'batch')}
                >
                  <option value="fixed">当前时点 · 两线同源</option>
                  <option value="batch">从创世配置配对重开</option>
                </select>
              </label>
              {batch && (
                <>
                  <label>
                    种子数量
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={count || ''}
                      onChange={(e) => setCount(+e.target.value)}
                    />
                  </label>
                  <label>
                    第几日干预
                    <input
                      type="number"
                      min={0}
                      max={3600000}
                      value={start}
                      onChange={(e) => setStart(+e.target.value)}
                    />
                  </label>
                </>
              )}
              <label>
                推演天数
                <input
                  type="number"
                  min={1}
                  max={3600000}
                  value={days || ''}
                  onChange={(e) => setDays(+e.target.value)}
                />
              </label>
            </div>
            {kind === 6 && (
              <label className="ex-json">
                变体指令 JSON
                <textarea
                  rows={6}
                  value={custom}
                  spellCheck={false}
                  onChange={(e) => {
                    changeCustom(e.target.value)
                    try {
                      const v = JSON.parse(e.target.value)
                      if (Array.isArray(v) && validInt(v.length, 3)) setVariants(v.length)
                    } catch {}
                  }}
                />
              </label>
            )}
            <div className="ex-budget">
              <span>
                控制组保留原状　·　{total} 局　·　记录约 {num(size, 2)} MiB
              </span>
              <small>
                {batch
                  ? '从种子 ' + w.seed + ' 递增，按编号配对。仅保留统计和可复跑的实验记录。'
                  : '种子 ' + w.seed + '，并排比较同一时点的副本。可将结果保留为分支。'}
              </small>
              <small>
                预计结束于 {date(book.startYear, (batch ? start : w.day) + days)}，第{' '}
                {(batch ? start : w.day) + days} 日。
              </small>
            </div>
            <div className="ex-cluster">
              <button
                className="primary"
                disabled={saving}
                onClick={() => {
                  setSetup(false)
                  void execute('start')
                }}
              >
                <FlaskConical size={18} />
                开始实验
              </button>
              <button
                disabled={saving}
                onClick={() => {
                  setSetup(false)
                  void execute('time')
                }}
              >
                <ChartNoAxesCombined size={17} />
                运行前两局
              </button>
            </div>
          </section>
        </div>
      )}
      {plan && !showEditor && (
        <div className="ex-job">
          <div className="ex-cluster">
            <h3>{templates[plan.params.kind]}</h3>
            <span role="status">
              {plan.state} · {finished} / {allocated} 局
            </span>
            {!running && (
              <button
                className="link"
                disabled={saving}
                onClick={() => {
                  setSetup(true)
                  setMessage('')
                  err('')
                }}
              >
                <ArrowLeft size={16} />
                调整方案
              </button>
            )}
          </div>
          <progress
            aria-label="实验总进度"
            max={allocated}
            value={finished + (incoming ? progress.done / progress.total : 0)}
          />
          <p className="muted">
            {incoming
              ? '种子 ' +
                progress.seed +
                '　' +
                groupName(progress.group, plan.params) +
                '　已推演 ' +
                progress.done +
                ' / ' +
                progress.total +
                ' 日 · 排队 ' +
                Math.max(0, allocated - finished - 1) +
                ' 局'
              : '用时 ' + num(plan.ms / 1000, 2) + ' 秒 · 每组推演 ' + plan.params.days + ' 日'}
          </p>
          <div className="ex-cluster">
            {running ? (
              <>
                <button onClick={() => interrupt('已暂停')}>
                  <Pause size={16} />
                  暂停实验
                </button>
                <button onClick={() => interrupt('已取消')}>
                  <X size={16} />
                  取消实验
                </button>
              </>
            ) : (
              <>
                {finished < allocated && (
                  <button className="primary" disabled={saving} onClick={() => execute('continue')}>
                    <Play size={16} />
                    继续实验
                  </button>
                )}
                {finished === allocated && plan.rows.some((r) => r.error) && (
                  <button disabled={saving} onClick={() => execute('retry')}>
                    <RotateCcw size={16} />
                    只重试失败组
                  </button>
                )}
              </>
            )}
          </div>
          {running && (
            <p className="muted">暂停后保留全部已完成的样本。续跑时，未完成的一局会从本组起点重新计算。</p>
          )}
        </div>
      )}
      {failure && (
        <p role="alert" className="warn">
          {failure}
        </p>
      )}
      {message && (
        <p role="status" className="gold">
          {message}
        </p>
      )}
      {plan && !running && !showEditor && (
        <Results
          plan={plan}
          seed={seed}
          setSeed={setSeed}
          keep={keep}
          disabled={saving || readonly}
          measure={measure}
          editMeasure={editMeasure}
          kept={kept}
        />
      )}
      <div className="ex-disclaimer">
        <span>这是模型内对比，不能推断现实中的因果关系。</span>
        <button disabled={running || saving} onClick={close}>
          返回地图
        </button>
      </div>
    </div>
  )
}
