import { useEffect, useMemo, useState } from 'react'
import type { Book } from '../archive/library'
import type { World, Row } from '../sim/state'
import { date } from '../sim/config'
import { download, line, num } from '../store'
import Chart from './Chart'
import {
  available,
  historyCsv,
  landmarks,
  measures,
  readValue,
  reduceSeries,
  type Scope,
  type Series,
} from './museumData'
import './museum.css'

type Props = {
  w: World
  go: (type: string, id: number) => void
  seek: (day: number, seq?: number) => void
  book: Book
  send: (kind: string, payload?: Row) => Promise<any>
  follow?: string[]
}
const ornaments: Record<string, string> = {
  tower: 'M6 32H34M10 32V8H15V13H18V8H22V13H25V8H30V32M16 32V24Q20 17 24 24V32M10 17H30',
  hull: 'M4 25H36L30 32H10L4 25M20 22V5L6 21H20M24 8L33 21H24ZM5 36Q12 33 19 36T35 36',
  crown: 'M8 26 5 12 14 20 20 8 26 20 35 12 32 26ZM9 30H31M20 20V23M13 34H27',
  banner: 'M11 34V6M10 10Q16 6 22 10T34 10L30 16 34 22Q28 26 22 22T11 22M6 34H16',
  path: 'M9 9H26Q34 9 34 15T26 21H13Q6 21 6 27T13 33H32M27 28 32 33 27 38M9 5A4 4 0 1 0 9 13A4 4 0 1 0 9 5',
  swords:
    'M6 34 13 27M8 22 18 32M34 34 27 27M32 22 22 32M16 25 6 12 6 6 12 6 25 18M22 20 28 12 34 6 34 12 24 25M18 22 13 27M27 27 20 20',
  orbit: 'M8 20A12 12 0 1 0 32 20A12 12 0 1 0 8 20M9 19C-12 41 28 25 35 14Q39 6 30 11M24 8V3M21 5H27',
  star: 'M20 3 24 15 37 20 24 25 20 37 16 25 3 20 16 15ZM30 5V11M27 8H33M8 28V34M5 31H11',
}
function Stamp({ name }: { name: string }) {
  return (
    <svg
      width="44"
      height="44"
      viewBox="0 0 40 40"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d={ornaments[name]} />
    </svg>
  )
}

function Collection({ w, book, send, seek, go }: Props) {
  const [filter, setFilter] = useState('全部')
  const [order, setOrder] = useState(false)
  const [name, rename] = useState('')
  const [city, chooseCity] = useState(0)
  const [error, report] = useState('')
  const [pending, wait] = useState(false)
  const branch = line(book)
  const marks = book.marks.filter((m) => m.branch === book.active)
  const items = useMemo(() => landmarks(w, w.events), [w])
  const when = (day: number) => date(w.config.startYear, day)
  const accessible = (day: number) => day >= branch.earliest.day && day <= Math.max(w.day, branch.head.day)
  const availableItems = items.filter((e) => filter === '全部' || (filter === '待发现') === (e.day == null))
  availableItems.sort((a, b) =>
    a.day == null ? 1 : b.day == null ? -1 : order ? b.day - a.day : a.day - b.day,
  )
  async function save() {
    if (!name.trim()) return
    wait(true)
    try {
      await send('MARK', { name: name.trim(), city })
      rename('')
      report('')
    } catch (e) {
      report(String(e))
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <div className="curator-tools">
        <label>
          展品
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            {['全部', '已发生', '待发现'].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <button onClick={() => setOrder(!order)}>日期 {order ? '↓ 从新到旧' : '↑ 从早到晚'}</button>
        <span className="muted">
          已收录 {items.filter((e) => e.day != null).length} / {items.length} 项
        </span>
      </div>
      {!availableItems.length && <p className="muted">此类别暂无展品。</p>}
      <div className="gallery">
        {availableItems.map((item) => (
          <article key={item.name} className={item.day == null ? 'prospect' : ''}>
            <Stamp name={item.symbol} />
            <div>
              <h3>{item.name}</h3>
              {item.day != null && (
                <p className="when">
                  {when(item.day)}
                  {item.end != null && ' 至 ' + (item.ongoing ? '今' : when(item.end))}
                </p>
              )}
              {item.note ? <p>{item.note}</p> : <p className="muted">待发现</p>}
              <p className="muted">{item.criterion}</p>
              {item.day != null &&
                (accessible(item.day) ? (
                  <button className="link" onClick={() => seek(item.day!, item.seq)}>
                    回到现场 ↗
                  </button>
                ) : (
                  <p className="muted">早于本档可回看的起点。</p>
                ))}
            </div>
          </article>
        ))}
      </div>
      <h3>收藏时刻 · {marks.length}</h3>
      <form
        className="curator-tools"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <label>
          此刻的名字
          <input
            value={name}
            onChange={(e) => rename(e.target.value)}
            required
            maxLength={60}
            placeholder="给此刻命名"
          />
        </label>
        <label>
          地点
          <select value={city} onChange={(e) => chooseCity(+e.target.value)}>
            <option value={0}>全局</option>
            {w.cities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={!name.trim() || pending}>
          收藏当前时刻
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {marks
        .slice()
        .sort((a, b) => b.at.day - a.at.day || b.at.seq - a.at.seq)
        .map((m, i) => (
          <div key={i} className="museum-mark">
            <div>
              <strong>{m.name}</strong>
              <p className="muted">
                {when(m.at.day)} · 第 {m.at.seq} 次修改后
              </p>
            </div>
            {m.city > 0 && w.cities[m.city - 1] && (
              <button className="link" onClick={() => go('city', m.city)}>
                {w.cities[m.city - 1]?.name}
              </button>
            )}
            <button className="link" onClick={() => seek(m.at.day, m.at.seq)}>
              回到此刻 ↗
            </button>
          </div>
        ))}
      {!marks.length && <p className="muted">收藏保留这一日的修改次序，随所属时间线保存。</p>}
    </>
  )
}
const descriptions: Record<string, string> = {
  pop: '统计时点的存活人数。',
  happiness: '按人数加权，聚落按当时的所属政体汇总。',
  food: '可用口粮库存除以每月理论需求。',
  gdp: '按固定基价计算的实际增加值。',
  perCapita: '实际增加值除以月末平均人口。',
  trade: '所有商路的实际交付量合计。',
  migration: '居民迁入减迁出，含拓殖。',
  wars: '按开战记录计数，每场战争只计一次。',
  tech: '各政体掌握的技术数相加，允许不同政体分别掌握同一项。',
  inequality: '各聚落内收入基尼系数按人口加权。',
  military: '最近完整月实发军饷。',
  warDead: '战斗实际扣减的人口。',
}
function Statistics({ w, go, seek, book, follow = [] }: Props) {
  const [annual, setAnnual] = useState(w.years.length > 0)
  const [scope, setScope] = useState<Scope>('world')
  const [query, search] = useState(''),
    [entity, searchEntity] = useState('')
  const [key, pick] = useState('pop')
  const [ids, choose] = useState<number[]>([1])
  const [a, from] = useState(0),
    [b, to] = useState(w.day)
  const [at, inspect] = useState(w.day),
    [count, show] = useState(50)
  const range = (annual ? w.years : w.months).filter((m) => m.day > 0 && m.day >= a && m.day <= b)
  const measure = available(key, scope, annual) ? key : 'pop'
  const [title, unit] = measures[measure]!
  const label = scope === 'city' ? '聚落' : scope === 'polity' ? '政体' : '全球'
  const list = scope === 'city' ? w.cities : w.polities
  const selected = scope === 'world' ? [0] : ids.filter((id) => list[id - 1])
  const series: Series[] = selected.map((id) => ({
    name: id ? list[id - 1]!.name : '全球',
    points: range.map((m) => [m.day, readValue(m, scope, id, measure)]),
  }))
  const recent = range.findLast((m) => m.day <= at) ?? range[0]
  const rank = (
    recent && scope !== 'world'
      ? list.map((s) => ({ id: s.id, name: s.name, value: readValue(recent, scope, s.id, measure) }))
      : []
  )
    .filter((t): t is { id: number; name: string; value: number } => t.value != null)
    .sort((a, b) => b.value - a.value || a.id - b.id)
  const max = Math.max(1, ...rank.map((x) => Math.abs(x.value)))
  const when = (d: number) => date(w.config.startYear, d)
  const branch = line(book)
  const jump = (d: number) => {
    if (d >= branch.earliest.day) seek(d)
  }
  const chooseScope = (s: Scope) => {
    setScope(s)
    searchEntity('')
    choose([1])
    show(50)
    if (!available(key, s, annual)) pick('pop')
  }
  const filters = Object.keys(measures).filter(
    (k) => available(k, scope, annual) && measures[k]![0].includes(query.trim()),
  )
  const searchList = list.filter((s) => s.name.includes(entity.trim()))
  const chart = reduceSeries(series)
  const isFlow = ['gdp', 'trade', 'perCapita', 'migration'].includes(measure)
  const period = isFlow
    ? annual
      ? '本年累计'
      : measure === 'migration'
        ? '最近一季'
        : '本月累计'
    : annual
      ? '年末读数'
      : '月末读数'
  const missing = series.length > 0 && series.every((s) => s.points.every((pt) => pt[1] == null))
  return (
    <>
      <div className="museum-tabs">
        {(
          [
            ['world', '全球'],
            ['polity', '国家与部落'],
            ['city', '聚落'],
          ] as const
        ).map(([s, name]) => (
          <button aria-pressed={scope === s} key={s} onClick={() => chooseScope(s)}>
            {name}
          </button>
        ))}
      </div>
      <div className="curator-tools">
        <label>
          周期
          <select
            value={annual ? 'year' : 'month'}
            onChange={(e) => {
              setAnnual(e.target.value === 'year')
              show(50)
              if (!available(key, scope, e.target.value === 'year')) pick('pop')
            }}
          >
            <option value="year">年度</option>
            <option value="month">近十年月度</option>
          </select>
        </label>
        <label>
          搜索指标
          <input
            type="search"
            value={query}
            onChange={(e) => {
              const q = e.target.value
              search(q)
              const first = Object.keys(measures).find(
                (k) => available(k, scope, annual) && measures[k]![0].includes(q.trim()),
              )
              if (first && q.trim()) pick(first)
            }}
            placeholder="例如口粮"
          />
        </label>
        <label>
          指标
          <select value={measure} onChange={(e) => pick(e.target.value)}>
            {filters.map((k) => (
              <option key={k} value={k}>
                {measures[k]![0]}
              </option>
            ))}
            {!filters.length && <option value={measure}>找不到匹配项</option>}
          </select>
        </label>
        <label>
          从第几日
          <input type="number" min={0} max={w.day} value={a} onChange={(e) => from(+e.target.value)} />
        </label>
        <label>
          至第几日
          <input type="number" min={0} max={w.day} value={b} onChange={(e) => to(+e.target.value)} />
        </label>
      </div>
      {scope !== 'world' && (
        <div className="museum-filter">
          <label>
            选择{label} · {selected.length}/4{' '}
            <input
              type="search"
              placeholder="输入名称筛选"
              value={entity}
              onChange={(e) => searchEntity(e.target.value)}
            />
          </label>
          <div>
            {searchList.map((x) => (
              <button
                key={x.id}
                aria-pressed={selected.includes(x.id)}
                disabled={selected.length === 4 && !selected.includes(x.id)}
                onClick={() =>
                  choose(selected.includes(x.id) ? selected.filter((k) => k !== x.id) : [...selected, x.id])
                }
              >
                {x.name}
                {x.dead != null ? '（已消亡）' : ''}
              </button>
            ))}
            {!searchList.length && <span className="muted">没有匹配的对象。</span>}
          </div>
        </div>
      )}
      <div className="museum-heading">
        <h3>
          {title} · {unit}
        </h3>
        <button
          disabled={!series.length || !range.length || b > w.day || a < 0 || !filters.length}
          onClick={() =>
            download(
              book.title + '-' + branch.name + '-' + title + '.csv',
              historyCsv(w, series, measure, annual, branch.name, book.engine),
              'text/csv;charset=utf-8',
            )
          }
        >
          下载 CSV
        </button>
      </div>
      <p className="muted">
        {period}。{descriptions[measure]}
        {scope === 'polity' && isFlow ? '按期末所属聚落合计。' : ''}指数与比例由当前时间线的结算数据生成。
      </p>
      {a > b || b > w.day || a < 0 ? (
        <p role="alert">请选择第 0 日至第 {w.day} 日之间的有效区间。</p>
      ) : !filters.length ? (
        <p>当前范围内没有对应指标。</p>
      ) : !range.length ? (
        <p>
          区间内没有已完成的{annual ? '年度' : '月份'}。
          {annual ? '年度数据在第 360 日首次结算。' : '月度数据保留最近 120 期。'}
        </p>
      ) : !series.length ? (
        <p>先选择要对比的{label}。</p>
      ) : missing ? (
        <p>该时段未记录所选对象，可能尚未出现或已经消亡。</p>
      ) : (
        <>
          <Chart series={chart} onSeek={jump} />
          <p className="muted">
            横轴为已完成日。缺失读数断线显示。
            {range.length > 360 ? '图中保留分段首尾和极值，完整数据可下载。' : ''}
            {branch.earliest.day
              ? '本档可回看起点为第 ' + branch.earliest.day + ' 日。'
              : '点击数据点回到当日。'}
          </p>
          <details>
            <summary>逐期明细 · {range.length} 期</summary>
            <div className="museum-table">
              <table>
                <thead>
                  <tr>
                    <th>日期</th>
                    {series.map((s, i) => (
                      <th key={i}>{s.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {range
                    .slice()
                    .reverse()
                    .slice(0, count)
                    .map((m, i) => (
                      <tr key={m.day}>
                        <td>
                          <button
                            className="link"
                            disabled={m.day < branch.earliest.day}
                            onClick={() => jump(m.day)}
                          >
                            {when(m.day)}
                          </button>
                        </td>
                        {series.map((s, j) => (
                          <td key={j}>{num(s.points[range.length - i - 1]![1], 4)}</td>
                        ))}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            {count < range.length && <button onClick={() => show(count + 100)}>查看更多</button>}
          </details>
        </>
      )}
      {scope !== 'world' && recent && a <= b && b <= w.day && a >= 0 && filters.length > 0 && (
        <>
          <h3>
            {label}排名 · {when(recent.day)}
          </h3>
          <label className="museum-range">
            查看其他时期
            <input
              type="range"
              aria-label="排名日期"
              aria-valuetext={when(recent.day)}
              min={0}
              max={Math.max(0, range.length - 1)}
              value={range.indexOf(recent)}
              onChange={(e) => inspect(range[+e.target.value]!.day)}
            />
          </label>
          {rank.map(
            (r, i) =>
              (i < 10 || follow.includes(scope + ':' + r.id)) && (
                <div className="rank" key={r.id}>
                  <span>{i + 1}</span>
                  <button className="link" onClick={() => go(scope, r.id)}>
                    {r.name}
                    {follow.includes(scope + ':' + r.id) ? ' ★' : ''}
                  </button>
                  <div className="bar">
                    <i style={{ width: (100 * Math.abs(r.value)) / max + '%' }} />
                  </div>
                  <span title={String(r.value)}>{num(r.value, 2)}</span>
                </div>
              ),
          )}
          {!rank.length && <p className="muted">当期没有可排名的对象。</p>}
          <p className="muted">
            按数值由高到低列出前十名及有记录的关注对象，同值按编号排序。柱长表示绝对值。
          </p>
        </>
      )}
    </>
  )
}
export default function Museum(props: Props) {
  const { w, book, send } = props
  const [section, switchTo] = useState('馆藏')
  const [full, load] = useState<{ years: Row[]; events: Row[] } | null>(null),
    [error, report] = useState('')
  const truncated = w.events[0]?.id > 1 || w.years[0]?.day > 360
  useEffect(() => {
    if (!truncated) return
    let active = true
    send('YEARBOOK')
      .then((data) => {
        if (active) load(data)
      })
      .catch((e) => {
        if (active) report(String(e))
      })
    return () => {
      active = false
    }
  }, [w.day, w.seq, book.active, truncated, send])
  const scene = full ? { ...w, ...full } : w
  const view = { ...props, w: scene }
  return (
    <div className="museum stack">
      <div className="museum-heading">
        <div>
          <strong>
            {book.title} · {line(book).name}
          </strong>
          <p className="muted">
            种子 {w.seed}　{date(w.config.startYear, w.day)}
          </p>
        </div>
        <div className="museum-tabs">
          {['馆藏', '统计与排名'].map((s) => (
            <button key={s} aria-pressed={section === s} onClick={() => switchTo(s)}>
              {s}
            </button>
          ))}
        </div>
      </div>
      {truncated && !full ? (
        <p>{error || '正在读取完整年鉴…'}</p>
      ) : section === '馆藏' ? (
        <Collection {...view} />
      ) : (
        <Statistics {...view} />
      )}
    </div>
  )
}
