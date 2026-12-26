import { useState, type ReactNode } from 'react'
import { alive, clip, type World, type Polity, type Person, type Row } from '../sim/state'
import { date, economy, tech } from '../sim/config'
import { mean, population, towns, countShares, roles, systems } from '../sim/social/common'
import './society.css'

type Go = (type: string, id: number) => void
type Props = { w: World; p: Polity; person?: Person; go: Go; tab: string }
const ability: Record<string, string> = {
  intellect: '智力',
  military: '军事',
  administration: '行政',
  diplomacy: '外交',
  ambition: '野心',
  integrity: '操守',
}
const mods: Record<string, string> = {
  laborEfficiency: '劳动效率',
  farmYield: '田地产量',
  gatherYield: '采集产量',
  spoilage: '存储损耗',
  freight: '运费',
  health: '医疗',
  education: '教育',
  automation: '自动化上限',
  reach: '航程',
  research: '研究效率',
  equipment: '装备',
  defense: '防御',
  administration: '行政',
  trust: '信任',
  cohesion: '凝聚',
  droughtBuffer: '旱灾缓冲',
  emissions: '排放',
  credit: '借款上限',
}
const short = (value: number) =>
  Math.abs(value) >= 1e8
    ? (value / 1e8).toFixed(2) + ' 亿'
    : Math.abs(value) >= 1e4
      ? (value / 1e4).toFixed(2) + ' 万'
      : value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
const pct = (x: number) => (Number.isFinite(x) ? (x * 100).toFixed(1) + '%' : '暂无记录')
function Kv({ k, v, hint }: { k: string; v: ReactNode; hint?: string }) {
  return (
    <div className="kv">
      <span>{k}</span>
      <span title={hint}>{v}</span>
    </div>
  )
}
function Bar({ n }: { n: number }) {
  return (
    <div className="bar" aria-hidden="true">
      <i style={{ width: clip(n) * 100 + '%' }} />
    </div>
  )
}
function Mark({ p }: { p: Polity }) {
  const forms = [
    'M10 30 20 16 25 24 31 18 40 30 M12 34 Q20 30 25 34 T38 34',
    'M25 12 V38 M13 20 Q24 20 25 31 Q26 20 37 20 M18 15 L25 22 32 15',
    'M12 31 L38 31 M16 26 L25 13 34 26 M19 35 H31 M25 17 V30',
    'M12 27 Q25 9 38 27 Q25 39 12 27 M16 33 25 37 34 33 M25 17 V11',
  ]
  return (
    <svg
      className="sigil"
      viewBox="0 0 50 50"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M25 2 45 12 V30 Q43 40 25 48 Q7 40 5 30 V12 Z" />
      <path d="M25 6 41 14 V30 Q40 38 25 44 Q10 38 9 30 V14 Z" opacity=".45" strokeWidth="1" />
      <path d={forms[p.culture % forms.length]} />
      {p.culture % 2 === 0 && <circle cx="25" cy="27" r="3.6" />}
    </svg>
  )
}
function Trace({ w, p }: { w: World; p: Polity }) {
  const [d, setDay] = useState<number | null>(null)
  const trend = w.months.flatMap((m) => {
    const owned = m.cities.filter((s: number[]) => s[5] === p.id)
    return owned.length ? [{ day: m.day, n: owned.reduce((t: number, c: number[]) => t + c[0]!, 0) }] : []
  })
  const at = trend.findIndex((x) => x.day === d)
  const i = at < 0 ? trend.length - 1 : at
  if (trend.length < 2) return <p className="muted">首次月结后可查看人口变化。</p>
  const min = Math.min(...trend.map((m) => m.n)),
    max = Math.max(...trend.map((m) => m.n))
  const px = (j: number) => 6 + (248 * j) / (trend.length - 1)
  const py = (n: number) => (max === min ? 33 : 57 - (47 * (n - min)) / (max - min))
  const line = trend.map((x, j) => px(j) + ',' + py(x.n)).join(' ')
  const x = trend[i]!
  return (
    <div className="poptrace">
      <div className="kv">
        <span>{date(w.config.startYear, x.day)}</span>
        <span>{x.n.toLocaleString('zh-CN')} 人</span>
      </div>
      <svg viewBox="0 0 260 66" aria-hidden="true">
        <path stroke="#375152" d="M6 10H254M6 33H254M6 57H254" fill="none" />
        <polygon points={'6,60 ' + line + ' 254,60'} fill="#f1c67e" fillOpacity=".09" />
        <polyline stroke="#f1c67e" strokeWidth="2" points={line} fill="none" />
        <path d={'M' + px(i) + ' 5V60'} stroke="#a9c4bf" strokeDasharray="3 3" />
        <circle cx={px(i)} cy={py(x.n)} r="4" fill="#f1c67e" stroke="#132e30" />
      </svg>
      <input
        type="range"
        min={0}
        max={trend.length - 1}
        value={i}
        onChange={(e) => setDay(trend[+e.target.value]!.day)}
        aria-label="逐月查看人口"
        aria-valuetext={date(w.config.startYear, x.day) + '，' + x.n + ' 人'}
      />
    </div>
  )
}
function Life({ w, go, person: x }: Props & { person: Person }) {
  const [limit, show] = useState(18)
  const age = Math.floor(((x.dead ?? w.day) - x.birth) / 360)
  const events = w.events.filter((e) => e.person === x.id || x.events.includes(e.id))
  const life = (id: number) => {
    const other = w.people[id - 1]
    return (
      other && (
        <button className="link" onClick={() => go('person', id)}>
          {other.name}
        </button>
      )
    )
  }
  return (
    <div className="civinfo stack">
      <Kv k={roles[x.role] || '居民'} v={age + ' 岁' + (alive(x) ? '' : ' · 已故')} />
      <Kv
        k="所属"
        v={
          <button className="link" onClick={() => go('polity', x.polity)}>
            {w.polities[x.polity - 1]?.name}
          </button>
        }
      />
      <Kv
        k="驻地"
        v={
          <button className="link" onClick={() => go('city', x.settlement)}>
            {w.cities[x.settlement - 1]?.name}
          </button>
        }
      />
      {x.parent > 0 && <Kv k="亲代" v={life(x.parent)} />}
      <h3>才干与性情</h3>
      <div className="skillgrid">
        {Object.entries(ability).map(([key, title]) => (
          <div key={key}>
            <Kv k={title} v={x[key]} />
            <Bar n={x[key] / 100} />
          </div>
        ))}
      </div>
      <p className="muted">数值范围 0–100。能力经职位影响研究、战斗、行政、外交、决策和廉政。</p>
      <h3>历任职务</h3>
      {x.terms.map((t: Row, i: number) => (
        <div key={i}>
          <strong>{roles[t.role]}</strong>
          <p className="muted">
            {date(w.config.startYear, t.start)} 至 {t.end != null ? date(w.config.startYear, t.end) : '今'}
          </p>
        </div>
      ))}
      <h3>生平纪事</h3>
      {events.slice(-limit).map((e) => (
        <button className="bioline" key={e.id} onClick={() => go('event', e.id)}>
          <span>{date(w.config.startYear, e.day)}</span>
          {e.reason || '查看记录'}
        </button>
      ))}
      {events.length > limit && <button onClick={() => show(limit + 18)}>展开更早的记录</button>}
      {!events.length && <p className="muted">当前记录中没有相关事件。</p>}
    </div>
  )
}
function Research({ w, p, go }: Props) {
  const [scope, filter] = useState('可研究')
  const know = (t: string) => p.tech.includes(t)
  const current = tech.nodes.find((t) => t.id === p.research)
  const filtered = tech.nodes.filter(
    (t) =>
      scope === '全部' ||
      (scope === '已掌握'
        ? know(t.id)
        : scope === '传入'
          ? p.spread[t.id]
          : !know(t.id) && t.requires.every(know) === (scope === '可研究')),
  )
  const prog = current ? p.progress[current.id] || 0 : 0
  const name = (id: string) => tech.nodes.find((n) => n.id === id)?.name
  const project = p.project
  return (
    <>
      <Kv k={'阶段 · ' + tech.stages[p.stage]} v={p.tech.length + ' / ' + tech.nodes.length + ' 项'} />
      {current ? (
        <>
          <h3>{current.name}</h3>
          <div>
            <Kv k="当前进度" v={short(prog) + ' / ' + current.cost} />
            <Bar n={prog / current.cost} />
          </div>
          <Kv k="本月研究点" v={w.day >= 30 ? '+' + short(p.researchRate || 0) : '等待月结'} />
          {!w.rules.researchRate && <p className="muted">创世或干预参数已暂停自主研究。</p>}
          <Kv k="教育投入指数" v={pct(p.edIndex)} />
          <Kv k="累计科研增益" v={pct(p.mod.research!)} />
          {p.directions?.length > 0 && (
            <details>
              <summary>上季研究候选与得分</summary>
              {p.directions.map((d: Row) => (
                <Kv key={d.id} k={name(d.id)!} v={d.score.toFixed(3)} />
              ))}
            </details>
          )}
        </>
      ) : (
        <p>已掌握全部首发技术。</p>
      )}
      {know('spaceflight') && (
        <>
          <h3>远航工程</h3>
          <Kv k="入轨供给" v={project.orbit + ' / 12 月'} />
          <Kv k="本批远航供给" v={project.voyage + ' / 24 月'} />
          <Kv k="已启航" v={project.voyages + ' 批'} />
          <p className="muted">{project.blockage || '本期物资已拨付'}</p>
        </>
      )}
      <h3>知识谱系</h3>
      <select value={scope} aria-label="筛选技术" onChange={(e) => filter(e.target.value)}>
        {['可研究', '已掌握', '缺前置', '传入', '全部'].map((k) => (
          <option key={k}>{k}</option>
        ))}
      </select>
      {!filtered.length && <p className="muted">此类技术尚无记录。</p>}
      {filtered.map((t) => {
        const missing = t.requires.filter((id) => !know(id))
        const source = p.origins[t.id],
          spread = p.spread[t.id]
        const products = economy.recipes
          .filter((r) => r.tech === t.id)
          .map((r) => economy.goods.find((g) => g.id === Object.keys(r.outputs)[0])?.name)
        return (
          <details key={t.id}>
            <summary>
              {t.name}
              <small>
                {know(t.id)
                  ? '已掌握'
                  : missing.length
                    ? '缺 ' + missing.length + ' 项'
                    : short(p.progress[t.id] || 0) + ' / ' + t.cost}
              </small>
            </summary>
            <p>
              {tech.stages[t.stage]} · {mods[t.modifier]} {t.add > 0 ? '+' : ''}
              {Math.round(100 * t.add)}%
            </p>
            {products.length > 0 && <p>开放生产 · {products.join('、')}</p>}
            {t.requires.length > 0 && (
              <p className="muted">
                前置 · {t.requires.map((id) => name(id) + (know(id) ? ' ✓' : '')).join('、')}
              </p>
            )}
            {source && (
              <p>
                {source.via} · {date(w.config.startYear, source.day)}
              </p>
            )}
            {spread && (
              <button className="link" onClick={() => go('event', spread.event)}>
                传自{w.polities[spread.source - 1]?.name} ↗
              </button>
            )}
            {source?.event > 0 && (
              <button className="link" onClick={() => go('event', source.event)}>
                查看掌握记录 ↗
              </button>
            )}
          </details>
        )
      })}
    </>
  )
}
export default function Society(props: Props) {
  const { w, p, person, go, tab } = props
  if (person) return <Life {...props} person={person} />
  if (!p) return <p>目标已不在当前时间线。</p>
  const loc = towns(w, p)
  const n = population(loc)
  const sum = (k: string) => loc.reduce((a, c) => a + (c[k] || 0), 0)
  const who = (id: number) => (
    <button className="link" onClick={() => go('person', id)}>
      {w.people[id - 1]?.name}
    </button>
  )
  const pol = (id: number) => (
    <button className="link" onClick={() => go('polity', id)}>
      {w.polities[id - 1]?.name}
    </button>
  )
  const city = (id: number) => (
    <button className="link" onClick={() => go('city', id)}>
      {w.cities[id - 1]?.name}
    </button>
  )
  const when = (d: number) => date(w.config.startYear, d)
  const cash = (k: string, v: number) => (
    <Kv k={k} v={Number.isFinite(v) ? short(v / 1000) : '待结算'} hint={v != null ? v + ' 厘' : ''} />
  )
  const count = (k: string, v: number) => <Kv k={k} v={short(v)} hint={String(v)} />
  const stock = loc.reduce((a, c) => a + (c.stock.food || 0), 0)
  const research = tech.nodes.find((t) => t.id === p.research)
  const assembly = p.lastCouncil
  const relations = w.relations.filter((r) => r.a === p.id || r.b === p.id)
  const wars = w.wars.filter((t) => t.a === p.id || t.b === p.id)
  if (!alive(p))
    return (
      <div className="civinfo stack">
        <h3>已消亡</h3>
        <p>
          {when(p.birth)} 至 {when(p.dead!)}
        </p>
        <p>{p.former?.join('、')}</p>
        {p.successors.map((id: number) => (
          <Kv key={id} k="继承政体" v={pol(id)} />
        ))}
        <p className="muted">可通过沿革查看改制或合并前的历史。</p>
      </div>
    )
  return (
    <div className="civinfo stack">
      {tab === '概览' && (
        <>
          <div className="sigilrow">
            <Mark p={p} />
            <div>
              <strong>{systems[p.system]}</strong>
              <p className="muted">
                {p.kind === 'band'
                  ? '部落 · ' + tech.stages[p.stage]
                  : p.stateDay < 0
                    ? '创世时已建国'
                    : when(p.stateDay) + '建国'}
              </p>
            </div>
          </div>
          {count('总人口', n)}
          <Kv k={p.kind === 'band' ? '主营地' : '首都'} v={city(p.capital)} />
          <Kv k="现任领袖" v={p.leader ? who(p.leader) : '代理中'} />
          <Kv k="口粮储备" v={n ? short(stock / n / 1000) + ' 月' : '无人'} />
          <div>
            <Kv k="凝聚力" v={pct(p.cohesion)} />
            <Bar n={p.cohesion} />
          </div>
          <div>
            <Kv k="幸福度" v={pct(mean(loc, 'happiness'))} />
            <Bar n={mean(loc, 'happiness')} />
          </div>
          {research && (
            <div>
              <Kv k={'研究 · ' + research.name} v={pct((p.progress[research.id] || 0) / research.cost)} />
              <Bar n={(p.progress[research.id] || 0) / research.cost} />
            </div>
          )}
          {p.kind === 'band' && (
            <>
              <h3>定居与建国</h3>
              <p className="muted">
                {p.gaps?.length
                  ? '上次年末尚缺 ' + p.gaps.join('、')
                  : '每年末检查人口 600、农业、连续十二月平均口粮覆盖 95%、库存一月、凝聚 55% 和已种植营地。'}
              </p>
            </>
          )}
          <h3>下辖聚落 · {loc.length}</h3>
          {loc
            .slice()
            .sort((a, b) => b.n - a.n || a.id - b.id)
            .map((c) => (
              <div className="kv" key={c.id}>
                {city(c.id)}
                <span title={String(c.n)}>{short(c.n)} 人</span>
              </div>
            ))}
        </>
      )}
      {tab === '人口' && (
        <>
          {count('居民总数', n)}
          <Trace w={w} p={p} />
          {count('上年出生', sum('births'))}
          {count('上年自然死亡', sum('deaths') + sum('extraDeaths'))}
          {count('上季净迁入', sum('migration'))}
          <Kv k="失业率" v={pct(mean(loc, 'unemployment'))} />
          <Kv k="识字率" v={pct(mean(loc, 'literacy'))} />
          {(['cultures', 'faiths'] as const).map((key) => (
            <section key={key}>
              <h3>{key === 'cultures' ? '文化群体' : '信仰分布'}</h3>
              {Object.entries(countShares(loc, key))
                .sort((a, b) => b[1] - a[1])
                .map(([id, amount]) => (
                  <div className="shareline" key={id}>
                    <Kv
                      k={+id ? w[key][+id - 1]?.name || '未知' : '无信仰'}
                      v={pct(amount / n)}
                      hint={amount + ' 人'}
                    />
                    <Bar n={amount / n} />
                  </div>
                ))}
            </section>
          ))}
        </>
      )}
      {tab === '财政与产业' && (
        <>
          {cash('国库结余', p.treasury)}
          {cash('未偿债务', p.debt)}
          <p className="muted">
            金额以记账单位计，1 单位合 1,000 厘。{p.kind === 'band' ? '部落以实物估值。' : ''}
          </p>
          <h3>最近月结</h3>
          {w.day >= 30 ? (
            <>
              {cash('实收税款', p.taxReceipts)}
              {cash('核定预算', p.budget)}
              {cash('实付福利', p.welfarePaid)}
              {cash('福利上限', p.welfareBudget)}
              {cash('实付教育', p.educationPaid)}
              {cash('实际军饷', p.soldierPay)}
              {cash('支出截留', p.corruptPaid)}
              {cash('债务偿付', p.debtService)}
              {p.defaultUntil > w.day && <p>违约停借至 {when(p.defaultUntil)}</p>}
            </>
          ) : (
            <p className="muted">本期尚未结算。</p>
          )}
          <h3>政策分配</h3>
          {Object.entries({
            taxRate: '税率',
            tariffRate: '关税率',
            educationShare: '教育份额',
            militaryShare: '军费份额',
            welfareShare: '福利份额',
            infrastructureShare: '基建份额',
            ubiShare: '福利内全民份额',
          }).map(([k, t]) => (
            <Kv key={k} k={t} v={pct(p.policy[k])} />
          ))}
          <h3>生产与分配</h3>
          <Kv
            k="所有权"
            v={({ private: '私人', shared: '全民', public: '国有' } as Row)[p.policy.ownership]}
          />
          {count('本月实际增加值', sum('gdp'))}
          <Kv
            k="机器工月占比"
            v={
              sum('humanWork') + sum('robotWork')
                ? pct(sum('robotWork') / (sum('humanWork') + sum('robotWork')))
                : '无生产工月'
            }
          />
          <p className="muted">按当月产出的基价总额排序，列出前五项。</p>
          {economy.goods
            .map((g) => ({
              name: g.name,
              value: loc.reduce((a, c) => a + ((c.ledger[g.id]?.produced || 0) * g.price) / 1e6, 0),
            }))
            .filter((x) => x.value > 0)
            .sort((a, b) => b.value - a.value)
            .slice(0, 5)
            .map((x) => (
              <Kv key={x.name} k={x.name} v={short(x.value)} />
            ))}
        </>
      )}
      {tab === '科技' && <Research {...props} />}
      {tab === '外交与军事' && (
        <>
          {count('在役兵员', sum('army'))}
          {count('军需储备', sum('arsenal') / 1000)}
          <Kv
            k="主动宣战"
            v={
              !w.rules.warAllowed || !w.rules.aggression
                ? '关闭'
                : ({ peace: '和平', balanced: '平衡', expansion: '扩张' } as Row)[p.policy.stance]
            }
          />
          <h3>双边关系</h3>
          {!relations.length && <p className="muted">尚未与其他政体直接接触。</p>}
          {relations.map((r) => {
            const id = r.a === p.id ? r.b : r.a
            const state = [
              r.war && '交战',
              r.trade && '通商',
              r.alliance && '防约',
              r.embargo && '禁运',
              r.truce > w.day && '停战',
            ]
              .filter(Boolean)
              .join(' · ')
            return (
              <div key={id} className="relation">
                <div className="kv">
                  {pol(id)}
                  <span>
                    {r.rho > 0 ? '+' : ''}
                    {r.rho.toFixed(2)}
                  </span>
                </div>
                <p className="muted">
                  {state || '无约'} · {r.reachable === false ? '近况未知' : '边界争议 ' + pct(r.dispute)}
                  {r.goal != null ? ' · 关系趋向 ' + r.goal.toFixed(2) : ''}
                </p>
                {r.trade && <p className="muted">通商至 {when(r.tradeUntil)}</p>}
              </div>
            )
          })}
          <h3>战争记录 · {wars.length}</h3>
          {!wars.length && <p className="muted">没有已记录的战争。</p>}
          {wars
            .slice()
            .reverse()
            .map((t) => (
              <details key={t.id} open={alive(t)}>
                <summary>
                  {w.polities[(p.id === t.a ? t.b : t.a) - 1]!.name} · {alive(t) ? '交战中' : '已结束'}
                </summary>
                <p>
                  {when(t.start)} 至 {alive(t) ? '今' : when(t.dead)}
                </p>
                <Kv k="争夺目标" v={city(t.cityB)} />
                {count('双方阵亡', t.lossA + t.lossB)}
                <Kv k="本方补给" v={pct(p.id === t.a ? t.supplyA : t.supplyB)} />
                <Kv k="本方士气" v={pct(p.id === t.a ? t.moraleA : t.moraleB)} />
                <Kv k="行军进程" v={pct(t.moved / Math.max(1, t.cost))} />
                <Kv k="占领进度" v={pct(t.progress)} />
                <button className="link" onClick={() => go('event', t.event)}>
                  查看开战记录 ↗
                </button>
              </details>
            ))}
        </>
      )}
      {tab === '政治与领袖' && (
        <>
          <Kv k="制度" v={systems[p.system]} />
          {p.proxy && <p>供电中断，文官代理中。</p>}
          <Kv k="合法性" v={pct(p.legitimacy)} />
          <Kv k="腐败" v={pct(p.policy.corruption)} />
          {Object.entries(roles)
            .filter(([k]) => p[k] > 0)
            .map(([key, t]) => (
              <Kv key={key} k={t} v={who(p[key])} />
            ))}
          <h3>上次议事</h3>
          {!assembly ? (
            <p className="muted">在第一个季末召集议事。</p>
          ) : (
            <>
              <p className="muted">{when(assembly.day)}</p>
              <strong>{assembly.choice}</strong>
              <Kv k="支持度" v={pct(assembly.support)} />
              <Kv k="口粮覆盖" v={pct(assembly.food)} />
              <Kv k="防务安全" v={pct(assembly.security)} />
              <Kv k="财政续航" v={pct(assembly.reserves)} />
              {assembly.options.length > 1 && <Kv k="领先次选" v={assembly.gap.toFixed(4)} />}
              <details open>
                <summary>内政方案与得分</summary>
                {assembly.options.map((o: Row) => (
                  <Kv key={o.id} k={o.name} v={o.score.toFixed(4)} />
                ))}
              </details>
              <details>
                <summary>外事提案</summary>
                {assembly.foreign.length ? (
                  assembly.foreign.map((o: Row) => (
                    <Kv
                      key={o.target + o.kind}
                      k={o.name + ' · ' + w.polities[o.target - 1]!.name}
                      v={o.score.toFixed(3)}
                    />
                  ))
                ) : (
                  <p className="muted">没有达到提案门槛的外交行动。</p>
                )}
                {assembly.blocked && <p>{assembly.blocked}</p>}
              </details>
              <h3>议事权重</h3>
              <p className="muted">按职业人口与制度权重计算。依次列出票权与最近四季满意度。</p>
              {assembly.interests.map((g: Row) => (
                <Kv
                  key={g.name}
                  k={g.name + ' × ' + g.weight}
                  v={pct(g.share) + ' / ' + pct(g.satisfaction)}
                />
              ))}
            </>
          )}
        </>
      )}
    </div>
  )
}
