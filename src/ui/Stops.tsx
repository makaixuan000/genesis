import { useState } from 'react'
import { AlarmClock, Check, Plus, Trash2, X } from 'lucide-react'
import type { World, Row } from '../sim/state'
import { alive } from '../sim/state'
import { calendar, date, dayOf, tech } from '../sim/config'
import { metric } from '../sim/metrics'
import './stops.css'

type Props = {
  w: World
  city: number
  stops: Row[]
  all: boolean
  save: (stops: Row[], all: boolean) => void
}
const options = [
  [
    '时间',
    [
      ['target', '到指定日'],
      ['year', '到指定年末'],
      ['every', '每隔若干日'],
    ],
  ],
  [
    '文明进程',
    [
      ['state', '首个国家成立'],
      ['war', '第一次战争'],
      ['steam', '工业革命'],
      ['democracy', '首个代议制国家'],
      ['synthesis', '首个通用智能'],
      ['voyage', '第一次远航'],
      ['unlocked', '指定技术解锁'],
    ],
  ],
  [
    '世界变化',
    [
      ['pop', '全球人口达到阈值'],
      ['decline', '一年内人口减少'],
      ['last', '仅余一个国家'],
      ['extinct', '指定国家或部落消亡'],
      ['extinction', '全球灭绝'],
    ],
  ],
  [
    '地点与人物',
    [
      ['food', '聚落口粮低于阈值'],
      ['shortage', '连续 3 个月口粮短缺'],
      ['blocked', '商路中断'],
      ['succession', '人物继任'],
      ['death', '人物离世'],
    ],
  ],
  [
    '更多读数',
    [
      ['treasury', '国库余额越过阈值'],
      ['happiness', '世界幸福度越过阈值'],
      ['unemployment', '失业率越过阈值'],
      ['gdp', '月度实际增加值越过阈值'],
      ['trade', '月度贸易量越过阈值'],
    ],
  ],
] as const
const names = Object.fromEntries(options.flatMap(([, group]) => group.map(([key, name]) => [key, name])))
const presets = ['target', 'every', 'state', 'food', 'war', 'shortage']
const thresholds: Record<string, [string, number, number]> = {
  treasury: ['国库余额 · 厘', 1000, 1],
  happiness: ['幸福度 · %', 50, 0.1],
  unemployment: ['失业率 · %', 25, 0.1],
  gdp: ['实际增加值 · 记账单位', 10000, 0.01],
  trade: ['月贸易总量 · 整单位', 100, 0.01],
}
const number = (x: number) => x.toLocaleString('zh-CN', { maximumFractionDigits: 6 })
const sectionLabel = (s: string) =>
  s === 'target'
    ? '到指定日'
    : s === 'every'
      ? '每月暂停'
      : s === 'shortage'
        ? '连续短缺'
        : s === 'food'
          ? '口粮预警'
          : names[s]
const title = (w: World, k: string, id: number) => {
  if (k === 'blocked') {
    const r = w.routes.find((v) => v.id === id)
    return r
      ? w.cities[r.a - 1]?.name + ' ⇄ ' + w.cities[r.b - 1]?.name + (r.sea ? ' · 海路' : ' · 陆路')
      : '原路线'
  }
  if (k === 'food' || k === 'shortage') return w.cities[id - 1]?.name
  if (k === 'death' || k === 'succession') return w.people[id - 1]?.name
  return w.polities[id - 1]?.name
}
function condition(w: World, key: string, id: number, n: number, direction: string, techId: string): Row {
  const target = title(w, key, id)
  const label: string = names[key]!,
    cross = (metric: string, value: number, text = label, dir = 'up') => ({
      kind: 'cross',
      metric,
      id,
      value,
      direction: dir,
      label: text,
    })
  const event = (type: string, filter: Row = {}, first = false, text = label) => ({
    kind: 'event',
    type,
    filter,
    first,
    label: text,
  })
  switch (key) {
    case 'target':
      return cross('day', n, '到第 ' + n + ' 日')
    case 'year':
      return cross('day', dayOf(w.config.startYear, n), (n < 0 ? '公元前 ' : '') + Math.abs(n) + ' 年末')
    case 'every':
      return { kind: 'every', days: n, anchor: w.day, label: '每隔 ' + n + ' 日' }
    case 'state':
    case 'war':
    case 'voyage':
      return event(key, {}, true)
    case 'steam':
    case 'synthesis':
      return event('tech', { tech: key, first: true })
    case 'democracy':
      return cross(key, 1)
    case 'pop':
      return cross('pop', n, '全球人口达到 ' + number(n) + ' 人')
    case 'decline':
      return cross('decline', n / 100, '一年内人口下降至少 ' + n + '%')
    case 'last':
      return cross('states', 2, '国家数从至少两个降至一个', 'down')
    case 'extinction':
      return cross('pop', 1, '全球灭绝', 'down')
    case 'extinct':
      return cross('extinct', 1, target + ' 消亡')
    case 'unlocked':
      return {
        ...cross('unlocked', 1, target + ' 解锁' + tech.nodes.find((t) => t.id === techId)?.name),
        tech: techId,
      }
    case 'food':
      return cross('food', n, target + ' 口粮储备低于 ' + n + ' 个月', 'down')
    case 'shortage':
      return cross('shortage', 3, target + ' 连续三月口粮满足率低于 80%')
    case 'blocked':
      return cross('blocked', 1, target + ' 中断')
    case 'succession':
    case 'death':
      return event(
        key,
        id ? { person: id } : {},
        false,
        id ? target + (key === 'death' ? '离世' : '继任首领') : '任一' + label,
      )
    default: {
      const normalized = ['unemployment', 'happiness'].includes(key)
      const name = key === 'treasury' ? target + '国库余额' : label.replace('越过阈值', '')
      return cross(
        key,
        normalized ? n / 100 : n,
        name +
          (direction === 'down' ? '低于 ' : '达到 ') +
          number(n) +
          (normalized ? '%' : key === 'treasury' ? ' 厘' : ''),
        direction,
      )
    }
  }
}
function describe(w: World, r: Row) {
  if (r.kind === 'every')
    return '下一次为第 ' + (r.anchor + (Math.floor((w.day - r.anchor) / r.days) + 1) * r.days) + ' 日'
  if (r.kind === 'event') {
    if (r.first && w.first[r.type]) return '已在第 ' + w.first[r.type].day + ' 日发生'
    if (r.filter?.first && w.inventions[r.filter.tech]) return '该技术已经出现'
    if (r.filter?.person && w.people[r.filter.person - 1]?.dead != null) return '所选人物已经离世'
    return ''
  }
  if (r.metric === 'blocked' && !w.routes.some((v) => v.id === r.id)) return '该路线已不存在'
  if (['unlocked', 'treasury'].includes(r.metric) && w.polities[r.id - 1]?.dead != null) return '该政体已消亡'
  if (['food', 'shortage'].includes(r.metric) && !w.cities[r.id - 1]?.n) return '该聚落已荒废'
  if (r.metric === 'day') return r.value > w.day ? date(w.config.startYear, r.value) : '该日期已过'
  const current = metric(w, r)
  if (current == null) return '需积累足够的历史记录后才能比较'
  if (r.direction === 'down' ? current < r.value : current >= r.value)
    return '当前已满足，只等待下一次越过阈值'
  return ''
}
export default function Stops({ w, city, stops, all, save }: Props) {
  const home = w.cities[city - 1]?.n ? w.cities[city - 1] : w.cities.find((s) => s.n)
  const [rows, setRows] = useState<Row[]>(stops),
    [together, setAll] = useState(all)
  const [key, choose] = useState('target'),
    [id, setTarget] = useState(0),
    [direction, change] = useState('up')
  const [techId, setTech] = useState('agriculture'),
    [error, fail] = useState('')
  const nextMonth = 30 * (Math.floor(w.day / 30) + 1)
  const [raw, input] = useState(String(nextMonth))
  const [pending, dirty] = useState(!stops.length)
  const [quickMode, highlight] = useState('target')
  const places = key === 'food' || key === 'shortage',
    nations = ['extinct', 'unlocked', 'treasury'].includes(key)
  const individuals = key === 'succession' || key === 'death'
  const optionsForId = places
    ? w.cities.filter((c) => c.n)
    : nations
      ? w.polities.filter(alive)
      : individuals
        ? w.people.filter(alive)
        : key === 'blocked'
          ? w.routes
          : []
  const requireId = places || nations || key === 'blocked'
  const fields: Record<string, [string, number, number]> = {
    target: ['目标日', nextMonth, 1],
    year: ['目标年 · 公元前填负数', calendar(w.config.startYear, w.day + 1).year, 1],
    every: ['间隔天数', 30, 1],
    food: ['储备月数', 1, 0.1],
    decline: ['滚动一年跌幅 · %', 10, 0.1],
    pop: ['目标人口', 1e9, 1],
    ...thresholds,
  }
  const n = Number(raw)
  function pick(k: string) {
    choose(k)
    highlight(k)
    dirty(true)
    fail('')
    change('up')
    if (fields[k]) input(String(fields[k]![1]))
    setTarget(
      k === 'blocked'
        ? w.routes.find((v) => !v.blocked)?.id || w.routes[0]?.id || 0
        : k === 'food' || k === 'shortage'
          ? home?.id || 0
          : ['extinct', 'unlocked', 'treasury'].includes(k)
            ? home?.polity || 0
            : 0,
    )
  }
  function build() {
    if (requireId && !optionsForId.some((v) => v.id === id)) throw Error('请先选择有效目标。')
    if (fields[key]) {
      if (!raw.trim() || !Number.isFinite(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER)
        throw Error('请填写有效数值。')
      if (fields[key]![2] === 1 && !Number.isSafeInteger(n)) throw Error('请填写整数。')
      if (key === 'target' && n <= w.day) throw Error('目标日应晚于第 ' + w.day + ' 日。')
      if (key === 'every' && (n < 1 || n > 3600000)) throw Error('间隔应在 1 至 3600000 日之间。')
      if (
        key === 'year' &&
        (!n || dayOf(w.config.startYear, n) <= w.day || !Number.isSafeInteger(dayOf(w.config.startYear, n)))
      )
        throw Error('请选择未来的年末，历法没有 0 年。')
      if (['decline', 'food', 'pop'].includes(key) && n <= 0) throw Error('此阈值需要大于 0。')
      if (['decline', 'happiness', 'unemployment'].includes(key) && (n < 0 || n > 100))
        throw Error('百分比应在 0 至 100 之间。')
    }
    const r = condition(w, key, id, n, direction, techId)
    if (r.first && w.first[r.type]) throw Error(describe(w, r) + '，请改用其他条件。')
    if (r.filter?.first && w.inventions[r.filter.tech])
      throw Error('此技术已经出现，可以改为等待指定政体解锁。')
    if (rows.some((row) => row.label === r.label)) throw Error('这个条件已经加入列表。')
    return [...rows, r]
  }
  function submit(andSave: boolean) {
    try {
      const next = andSave && !pending ? rows : build()
      if (andSave) {
        save(next, together)
        return
      }
      setRows(next)
      dirty(false)
      fail('')
      highlight('')
    } catch (e) {
      fail((e as Error).message)
    }
  }
  const current = fields[key]
  return (
    <div className="stop-panel stack">
      <div className="stop-chip">
        {presets.map((k) => (
          <button type="button" key={k} aria-pressed={quickMode === k} onClick={() => pick(k)}>
            {sectionLabel(k)}
          </button>
        ))}
      </div>
      <div className="stop-compose">
        <label>
          停止条件
          <select value={key} onChange={(e) => pick(e.target.value)}>
            {options.map(([name, options]) => (
              <optgroup key={name} label={name}>
                {options.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        {(requireId || individuals) && (
          <label>
            {places ? '聚落' : nations ? '政体' : individuals ? '人物' : '商路'}
            <select
              value={id}
              onChange={(e) => {
                dirty(true)
                setTarget(+e.target.value)
                fail('')
              }}
            >
              {individuals && <option value={0}>任一在世人物</option>}
              {requireId && !optionsForId.length && <option value={0}>暂无可用目标</option>}
              {optionsForId.map((x) => (
                <option key={x.id} value={x.id}>
                  {title(w, key, x.id)}
                  {individuals ? ' · ' + w.polities[(x as Row).polity - 1]?.name : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        {key === 'unlocked' && (
          <label>
            技术
            <select
              value={techId}
              onChange={(e) => {
                dirty(true)
                setTech(e.target.value)
              }}
            >
              {tech.nodes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {w.polities[id - 1]?.tech.includes(t.id) ? ' · 已掌握' : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        {thresholds[key] && (
          <label>
            穿越方向
            <select
              value={direction}
              onChange={(e) => {
                dirty(true)
                change(e.target.value)
              }}
            >
              <option value="up">上升至或超过</option>
              <option value="down">降至以下</option>
            </select>
          </label>
        )}
        {current && (
          <label>
            {current[0]}
            <input
              aria-label={current[0]}
              type="number"
              value={raw}
              step={current[2]}
              onChange={(e) => {
                dirty(true)
                input(e.target.value)
                fail('')
              }}
            />
          </label>
        )}
        <button className="stop-add" type="button" onClick={() => submit(false)}>
          <Plus size={16} />
          添加条件
        </button>
      </div>
      {key === 'every' && <p className="muted">从当前第 {w.day} 日算起，之后每隔指定天数暂停一次。</p>}
      {error && (
        <p className="warn" role="alert">
          {error}
        </p>
      )}
      <div className="stop-line">
        <h3>已添加 · {rows.length}</h3>
        {(rows.length > 0 || pending) && (
          <button
            className="link"
            onClick={() => {
              setRows([])
              dirty(false)
              highlight('')
              fail('')
            }}
          >
            <Trash2 size={15} />
            清空条件
          </button>
        )}
      </div>
      <div className="stop-rows">
        {rows.map((r, i) => {
          const detail = describe(w, r)
          return (
            <div className="stop-line" key={i}>
              <div>
                {r.label}
                {detail && <small className="muted">{detail}</small>}
              </div>
              <button
                type="button"
                className="icon"
                aria-label={'移除' + r.label}
                onClick={() => {
                  setRows(rows.filter((_, j) => i !== j))
                  fail('')
                }}
              >
                <X size={17} />
              </button>
            </div>
          )
        })}
        {pending && (
          <p className="muted">
            <AlarmClock size={14} /> 保存时会同时加入正在编辑的条件。
          </p>
        )}
        {!pending && !rows.length && (
          <p className="muted">继续播放时不使用自定义条件。全球灭绝或海侵需决策时仍会自动暂停。</p>
        )}
      </div>
      <label className="stop-line">
        触发方式
        <select value={together ? 'all' : 'any'} onChange={(e) => setAll(e.target.value === 'all')}>
          <option value="any">满足任一条件</option>
          <option value="all">同日触发全部条件</option>
        </select>
      </label>
      <p className="muted">条件在播放时生效，按整日判定。满足中的阈值不会反复触发，需先离开再进入。</p>
      <button className="primary" type="button" onClick={() => submit(true)}>
        <Check size={17} />
        保存条件
      </button>
    </div>
  )
}
