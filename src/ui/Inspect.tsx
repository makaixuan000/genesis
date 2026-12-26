import { useEffect, useState } from 'react'
import { ArrowLeft, LocateFixed, Star, X, ChevronRight, History, Wheat, Landmark } from 'lucide-react'
import type { World, Settlement, Row } from '../sim/state'
import { date, tech } from '../sim/config'
import { biomes } from '../sim/geo'
import { foodMonths, metrics } from '../sim/metrics'
import { num, pct, panel, at, send, title, eventText, report, toast } from '../store'
import { actionNames } from './Edit'
import Society from './Society'
import Ledger from './Ledger'
import type { Seek } from './Timeline'
export type Target = { type: string; id: number }
export type Go = (type: string, id: number) => void
function Food({ w, s }: { w: World; s: Settlement }) {
  const values = w.months
    .slice(-12)
    .map((m) => m.cities[s.id - 1]?.[1])
    .filter((n) => n != null) as number[]
  const [i, set] = useState<number>()
  if (values.length < 2) return <small className="muted">第 30 日将记录首月收支</small>
  const max = Math.max(...values, 1.25),
    x = (n: number) => 4 + (n / (values.length - 1)) * 272,
    y = (v: number) => 74 - (v / max) * 67,
    pt = values.map((v, i) => x(i) + ',' + y(v)).join(' '),
    j = Math.min(i ?? values.length - 1, values.length - 1)
  return (
    <div
      tabIndex={0}
      role="img"
      aria-label="口粮月数变化，左右键读数"
      onKeyDown={(e) => {
        if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
          e.stopPropagation()
          set(Math.max(0, Math.min(values.length - 1, j + (e.key === 'ArrowLeft' ? -1 : 1))))
        }
      }}
      onMouseMove={(e) =>
        set(
          Math.round(
            ((e.clientX - e.currentTarget.getBoundingClientRect().left) / e.currentTarget.offsetWidth) *
              (values.length - 1),
          ),
        )
      }
      onMouseLeave={() => set(undefined)}
    >
      <svg viewBox="0 0 280 80" width="100%">
        <path d={'M4 74 L' + pt + ' L276 74Z'} fill="#f1c67e20" />
        <path d={'M4 ' + y(1) + 'H276'} stroke="#8ba7a1" strokeDasharray="4 4" />
        <polyline points={pt} stroke="#f1c67e" strokeWidth="2" fill="none" />
        <circle r="4" fill="#f1c67e" cx={x(j)} cy={y(values[j]!)} />
      </svg>
      <div className="kv">
        <small>第 {w.months.at(j - values.length)?.day} 日</small>
        <small>{num(values[j], 3)} 个月</small>
      </div>
    </div>
  )
}
export const eventName = (e: Row) =>
  [actionNames[e.op] || title(e), e.nameAtTime || e.place || ''].filter(Boolean).join(' · ')
function EventInfo({ w, e, go, seek }: { w: World; e: Row; go: Go; seek: Seek }) {
  if (!e) return <p>此处未收录事件，请在年鉴中检索。</p>
  const parents = e.parentEventIds || e.parents || [],
    children = w.events.filter((c) => c.parentEventIds?.includes(e.id))
  return (
    <div className="stack">
      <small>
        {date(w.config.startYear, e.day)} · {at(e.day, e.seq)}
      </small>
      <h3>发生了什么</h3>
      <p>
        {eventName(e)}　{e.place}
      </p>
      <p>{typeof e.reason === 'string' ? e.reason : ''}</p>
      <h3>直接依据</h3>
      <pre>
        {JSON.stringify(e.before ?? '缺少直接证据', null, 2)} →{' '}
        {JSON.stringify(
          e.after ?? '缺少直接证据',
          (k, v) => (Array.isArray(v) && v.length > 12 ? v.length + ' 项' : v),
          2,
        )}
      </pre>
      {Array.isArray(parents) &&
        parents.map((id: number) => (
          <button key={id} onClick={() => go('event', id)}>
            来源记录 #{id}
          </button>
        ))}
      {e.settlement > 0 && (
        <button onClick={() => go('city', e.settlement)}>
          定位聚落 · {w.cities[e.settlement - 1]?.name}
        </button>
      )}
      {e.polity > 0 && (
        <button onClick={() => go('polity', e.polity)}>查看政体 · {w.polities[e.polity - 1]?.name}</button>
      )}
      {e.person > 0 && (
        <button onClick={() => go('person', e.person)}>人物 · {w.people[e.person - 1]?.name}</button>
      )}
      <button className="primary" onClick={() => seek(e.day, e.seq)}>
        回到现场
      </button>
      <h3>后续关联</h3>
      {!children.length && <p className="muted">没有记录直接后续。同期变化不一定由此引起。</p>}
      {children.map((c) => (
        <button key={c.id} onClick={() => go('event', c.id)}>
          {eventName(c)}
        </button>
      ))}
    </div>
  )
}
function Terrain({ w, i, go }: { w: World; i: number; go: Go }) {
  const m = w.map,
    r = w.regions[m.region[i] - 1]
  if (i < 0 || i >= m.width * m.height) return <p>南北边界之外。请返回地图内选择一个位置。</p>
  const month = Math.floor(w.day / 30) * 30,
    flow = m.flow[i],
    outlet = flow >= 0 && m.heightMap[flow] <= 0
  const maritime = w.routes.filter((route) => route.sea && route.path.includes(i))
  return (
    <div className="stack">
      <p>
        坐标　{i % m.width}，{Math.floor(i / m.width)}　·　{biomes[m.biome[i]]}
      </p>
      <div className="kv">
        <span>{r ? '海拔' : '水深'}</span>
        <b>{Math.abs(m.heightMap[i])} 米</b>
      </div>
      {r ? (
        <>
          <button
            onClick={() => {
              if (r.polity) go('polity', r.polity)
              else toast('尚未有政体定居')
            }}
          >
            {w.polities[r.polity - 1]?.name || '无主土地'}
          </button>
          {r.occupier > 0 && (
            <button onClick={() => go('polity', r.occupier)}>
              占领方 · {w.polities[r.occupier - 1]?.name}
            </button>
          )}
          <small className="muted">
            第 {r.id} 区 · {r.changed ? '最近变动于第 ' + r.changed + ' 日' : '创世时划定'}
          </small>
          <div className="kv">
            <span>适居面积</span>
            <b>{num(r.area, 2)} 标准格</b>
          </div>
          <div className="kv">
            <span>本格肥力</span>
            <b>{m.fertility[i]}%</b>
          </div>
          {m.river[i] > 0 && (
            <div className="kv">
              <span>{outlet ? '入海口' : '河道'}</span>
              <b>{outlet ? '海洋' : '流向 ' + (flow % m.width) + '，' + Math.floor(flow / m.width)}</b>
            </div>
          )}
          <h3>区域气候</h3>
          <div className="kv">
            <span>区域气温</span>
            <b>{num(r.temp)} °C</b>
          </div>
          <div className="kv">
            <span>年化雨量</span>
            <b>{num(r.rain)} 毫米</b>
          </div>
          <div className="kv">
            雨量基准<b>{num(r.baseRain)} 毫米</b>
          </div>
          <div className="kv">
            耕作肥力<b>{pct(r.F)}</b>
          </div>
          <div className="kv">
            水分指数<b>{pct(r.W)}</b>
          </div>
          <div className="kv">
            污染<b>{pct(r.pollution)}</b>
          </div>
          {r.river && (
            <div className="kv">
              上游汇流比<b>{w.day || r.riverWeight ? pct(r.riverWeight) : '基准'}</b>
            </div>
          )}
          {r.drought > 0 && (
            <p className="warn">
              干旱令降水减少 {pct(r.drought)}，持续到第 {r.droughtUntil} 日。
            </p>
          )}
          {w.effects
            .filter((e) => e.regionIds?.includes(r.id))
            .map((e) => (
              <div key={e.id}>
                {actionNames[e.op]} · 剩余 {e.until - w.day} 日
              </div>
            ))}
          <h3>区域资源</h3>
          <small className="muted">
            {month
              ? '按第 ' + month + ' 日的月末开采速度估算。林木估计未扣除再生量。'
              : '首个月末后显示开采速度。'}
          </small>
          {Object.entries(r.resources).map(([k, n]) => {
            const q = month && r.extractionDay === month ? r.extraction?.[k] || 0 : 0
            return (
              <div key={k}>
                <div className="kv">
                  <span>
                    {({ wood: '林木', coal: '煤', oil: '原油', copper: '铜', ironOre: '铁矿' } as Row)[k]}
                  </span>
                  <b title={String(n / 1000)}>{num(n / 1000, 3)}</b>
                </div>
                {month > 0 && (
                  <small className="muted">
                    上月开采 {num(q / 1000, 3)}　
                    {q > 0 ? '可采约 ' + num(n / q, 1) + ' 个月' : '耗尽时间未知'}
                  </small>
                )}
              </div>
            )
          })}
          {w.cities
            .filter((c) => c.region === r.id)
            .map((c) => (
              <button key={c.id} onClick={() => go('city', c.id)}>
                {c.name}
              </button>
            ))}
        </>
      ) : (
        <>
          <p>海域 · {maritime.length} 条航线经过</p>
          {maritime.map((route) => (
            <button key={route.id} className="item" onClick={() => go('city', route.a)}>
              <span>
                {w.cities[route.a - 1]?.name} ↔ {w.cities[route.b - 1]?.name}
              </span>
              <small>
                {route.blocked || (month ? '月货量 ' + num(route.used / 1000, 2) : '等待首月结算')}
              </small>
            </button>
          ))}
        </>
      )}
    </div>
  )
}
export function Inspector({
  w,
  target,
  go,
  back,
  close,
  focus,
  edit,
  follow,
  pin,
  tab,
  change,
  seek,
  archived,
}: {
  w: World
  target: Target
  go: Go
  back?: () => void
  close: () => void
  focus: () => void
  edit: () => void
  follow: string[]
  pin: (s: string) => void
  tab: string
  change: (s: string) => void
  seek: Seek
  archived?: Row
}) {
  const { type, id } = target,
    person = type === 'person' ? w.people[id - 1] : undefined
  const s = w.cities[(type === 'city' ? id : 1) - 1] || w.cities[0]!,
    p = w.polities[(type === 'polity' ? id : person?.polity || s.polity) - 1] || w.polities[0]!,
    e = w.events.find((v) => v.id === id) || archived
  const city = type === 'city',
    pol = type === 'polity',
    token = type + ':' + id
  const h =
    person?.name ||
    (pol
      ? p.name
      : city
        ? s.name
        : type === 'tile'
          ? biomes[w.map.biome[id]]
          : type === 'event'
            ? '事件记录'
            : '世界总览')
  const tabs = city
    ? ['概览', '人口', '经济', '贸易', '沿革']
    : pol
      ? ['概览', '人口', '财政与产业', '科技', '外交与军事', '政治与领袖', '沿革']
      : []
  const selected = tabs.includes(tab) ? tab : '概览'
  const events = w.events
    .filter((v) => (pol ? v.polity === id : v.settlement === id))
    .slice(-60)
    .reverse()
  const food = s.ledger?.food,
    ag = tech.nodes.find((n) => n.id === 'agriculture')!,
    m = metrics(w)
  return (
    <div className="contents">
      <header>
        <div className="stack tight">
          <div className="row">
            {back && (
              <button className="icon" aria-label="返回" onClick={back}>
                <ArrowLeft />
              </button>
            )}
            {city ? (
              <button className="link" onClick={() => go('polity', p.id)}>
                {p.name} <ChevronRight size={15} />
              </button>
            ) : (
              <small className="muted">万年志 / {at(w.day, w.seq)}</small>
            )}
          </div>
          <h2>{h}</h2>
        </div>
        <div className="row tight">
          {(city || pol || person) && (
            <>
              <button className="icon" onClick={() => pin(token)} title="关注">
                <Star fill={follow.includes(token) ? 'currentColor' : 'none'} />
              </button>
              <button className="icon" onClick={focus} title="定位">
                <LocateFixed />
              </button>
            </>
          )}
          <button className="icon" aria-label="关闭详情" onClick={close}>
            <X />
          </button>
        </div>
      </header>
      {tabs.length > 0 && (
        <nav className="tabs">
          {tabs.map((k) => (
            <button className={selected === k ? 'on' : ''} key={k} onClick={() => change(k)}>
              {k}
            </button>
          ))}
        </nav>
      )}
      <div className="scroll stack" key={type + id + selected}>
        {selected === '沿革' ? (
          events.length ? (
            events.map((e) => (
              <button key={e.id} className="item" onClick={() => go('event', e.id)}>
                <span>{eventName(e)}</span>
                <small>第 {e.day} 日</small>
              </button>
            ))
          ) : (
            <p>尚无沿革</p>
          )
        ) : type === 'event' ? (
          <EventInfo w={w} e={e!} go={go} seek={seek} />
        ) : type === 'tile' ? (
          <Terrain w={w} i={id} go={go} />
        ) : pol || person ? (
          <Society w={w} p={p} person={person} go={go} tab={selected} />
        ) : city ? (
          selected === '概览' ? (
            <>
              <div className="kv">
                <span>总人口</span>
                <strong>{num(s.n)} 人</strong>
              </div>
              <div className="kv">
                本季净迁徙
                <strong>{w.day >= 90 ? (s.migration > 0 ? '+' : '') + num(s.migration) : '待季末'}</strong>
              </div>
              {s.port ? (
                <div className="kv">
                  <span>进口计划完成率</span>
                  <strong>{food?.ordered ? pct(food.imports / food.ordered) : '无计划'}</strong>
                </div>
              ) : (
                <div className="kv">
                  居民幸福度<strong>{pct(s.happiness)}</strong>
                </div>
              )}
              <hr />
              <button className="summaryLine" onClick={() => change('经济')}>
                <Wheat />
                口粮储备<b>{num(foodMonths(s), 2)} 个月</b>
                <ChevronRight />
              </button>
              <Food s={s} w={w} />
              <div className="kv">
                可用口粮<span>{num((s.stock.food || 0) / 1000, 3)} 单位</span>
              </div>
              <div className="kv">
                每月需求<span>{num(s.n)} 单位</span>
              </div>
              {food ? (
                <div className="notice">
                  <h3>上次月结</h3>
                  <p>
                    产出 {num(food.produced / 1000, 3)}　进口 {num(food.imports / 1000, 3)}
                    <br />
                    消费 {num(food.consumed / 1000, 3)}　损耗 {num(food.loss / 1000, 3)}
                  </p>
                  <button className="link" onClick={() => change('经济')}>
                    查看完整月账 <ChevronRight />
                  </button>
                </div>
              ) : (
                <p className="muted">初始储备由创世配置分配，之后由本地生产和贸易补充。</p>
              )}
              {s.port && (
                <button onClick={() => change('贸易')}>港口{s.open ? '开放' : '关闭'} · 追踪商路</button>
              )}
              {p.kind === 'band' ? (
                <>
                  <h3>定居与建国</h3>
                  <div className="kv">
                    农业研究
                    <span className="gold">
                      {p.tech.includes('agriculture')
                        ? '已掌握'
                        : pct((p.progress.agriculture || 0) / ag.cost)}
                    </span>
                  </div>
                  <div className="bar">
                    <i
                      style={{
                        width: pct(
                          p.tech.includes('agriculture') ? 1 : (p.progress.agriculture || 0) / ag.cost,
                        ),
                      }}
                    />
                  </div>
                  <p className="muted">
                    年末需人口 ≥ 600，凝聚 ≥ 55%，农业定居，过去 12 月平均温饱 ≥ 95%，粮仓 ≥ 1 个月。
                  </p>
                  <button className="link" onClick={() => go('polity', p.id)}>
                    凝聚 {pct(p.cohesion)} · 查看议事
                  </button>
                </>
              ) : (
                <button onClick={() => go('polity', p.id)}>
                  <Landmark />
                  {p.name} · 国家详情
                </button>
              )}
              <button className="link" onClick={() => go('tile', s.tile)}>
                查看气候、肥力与矿藏
              </button>
            </>
          ) : (
            <Ledger w={w} s={s} go={go} tab={selected} />
          )
        ) : (
          <>
            {['pop', 'bands', 'states', 'stock', 'happiness', 'gdp', 'trade', 'tech'].map((k, i) => (
              <div key={k} className="kv">
                <span>
                  {['人口', '部落', '国家', '口粮', '幸福度', '月产出', '货运量', '已知技术合计'][i]}
                </span>
                <b>{k === 'happiness' ? pct(m[k]) : num(m[k])}</b>
              </div>
            ))}
            <button onClick={() => panel('search')}>定位国家与聚落</button>
            <button onClick={() => panel('museum')}>查看统计与馆藏</button>
          </>
        )}
      </div>
      {type !== 'event' && (
        <footer className="stack">
          <button onClick={() => panel('events')}>
            <History />
            追溯事件
          </button>
          <button className="primary" onClick={edit}>
            干预此地
          </button>
        </footer>
      )}
    </div>
  )
}
export function Search({
  w,
  go,
  events,
  follow,
  target,
}: {
  w: World
  go: Go
  events: boolean
  follow: string[]
  target?: Target
}) {
  const [q, query] = useState(''),
    [mode, choose] = useState(events ? 'event' : 'all'),
    [limit, more] = useState(70),
    [all, log] = useState(w.events),
    [type, setType] = useState(''),
    [severity, level] = useState(0),
    [min, from] = useState(0),
    [only, filter] = useState(false),
    [fav, favorites] = useState(false)
  useEffect(() => {
    if (w.events.length >= 5000)
      send('YEARBOOK')
        .then((r) => log(r.events))
        .catch(report)
  }, [])
  const rows: Row[] = []
  function include(kind: string, v: Row) {
    const name = kind === 'event' ? eventName(v) : v.name,
      subtitle =
        kind === 'city'
          ? w.polities[v.polity - 1]?.name + ' · ' + num(v.n) + ' 人'
          : kind === 'polity'
            ? v.kind === 'state'
              ? '国家'
              : '部落'
            : kind === 'person'
              ? (w.polities[v.polity - 1]?.name || '') + ' · ' + (v.dead != null ? '已故' : '在世')
              : at(v.day, v.seq)
    if (
      fav &&
      !follow.includes(kind + ':' + v.id) &&
      !(
        kind === 'event' &&
        follow.some((a) => ['city:' + v.settlement, 'polity:' + v.polity, 'person:' + v.person].includes(a))
      )
    )
      return
    if (!q || [name, subtitle, v.reason, JSON.stringify(v.former)].join(' ').includes(q))
      rows.push({ kind, name, subtitle, id: v.id })
  }
  if (mode === 'all' || mode === 'city') w.cities.forEach((c) => include('city', c))
  if (mode === 'all' || mode === 'polity') w.polities.forEach((c) => include('polity', c))
  if (mode === 'all' || mode === 'person') w.people.forEach((c) => include('person', c))
  if (mode === 'all' || mode === 'event')
    for (const e of all.slice().reverse()) {
      if ((type && e.type !== type) || (e.severity || 1) < severity || e.day < min) continue
      if (only && target && e[target.type === 'city' ? 'settlement' : target.type] !== target.id) continue
      include('event', e)
    }
  return (
    <div className="stack">
      <input
        autoFocus
        type="search"
        placeholder="检索国名、旧名、地点、人物或事件"
        value={q}
        onChange={(e) => query(e.target.value)}
      />
      <div className="row wrap">
        <select value={mode} onChange={(e) => choose(e.target.value)}>
          {Object.entries({
            all: '全部对象',
            city: '聚落',
            polity: '国家与部落',
            person: '人物',
            event: '历史事件',
          }).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <label>
          <input type="checkbox" checked={fav} onChange={(e) => favorites(e.target.checked)} />
          仅关注
        </label>
      </div>
      {mode === 'event' && (
        <div className="row wrap">
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">所有类型</option>
            {Object.entries(eventText).map(([k, n]) => (
              <option key={k} value={k}>
                {n}
              </option>
            ))}
          </select>
          <select value={severity} onChange={(e) => level(+e.target.value)}>
            <option value="0">全部等级</option>
            <option value="2">重要</option>
            <option value="3">重大</option>
          </select>
          <label>
            起始日 <input type="number" min={0} value={min} onChange={(e) => from(+e.target.value)} />
          </label>
          {target && (
            <label>
              <input type="checkbox" checked={only} onChange={(e) => filter(e.target.checked)} />
              当前对象
            </label>
          )}
        </div>
      )}
      <small className="muted">{rows.length} 条记录</small>
      <div>
        {rows.slice(0, limit).map((r) => (
          <button className="item" key={r.kind + r.id} onClick={() => go(r.kind, r.id)}>
            <b>{r.name}</b>
            <small>{r.subtitle}</small>
          </button>
        ))}
      </div>
      {rows.length > limit && <button onClick={() => more(limit + 70)}>展开更多</button>}
    </div>
  )
}
