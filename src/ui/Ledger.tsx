import { useState } from 'react'
import type { World, Settlement, Row, Route } from '../sim/state'
import goodsTable from '../../spec/economy.json'
import './ledger.css'

type Props = { w: World; s: Settlement; go: (type: string, id: number) => void; tab: string }
const number = (v: number, digits = 2) =>
  Number.isFinite(v) ? v.toLocaleString('zh-CN', { maximumFractionDigits: digits }) : '—'
const signed = (v: number) => (v > 0 ? '+' : '') + number(v, 3)
const ratio = (v: number) => (Number.isFinite(v) ? number(v * 100, 1) + '%' : '—')
const amount = (v: number) => number(v / 1000, 3)
const labels = Object.fromEntries(goodsTable.goods.map((g) => [g.id, g.name]))
const descriptions: Record<string, string> = {
  forage: '采集',
  bakery: '烘焙',
  porridge: '煮粥',
  fishCook: '熟鱼',
  canning: '果蔬加工',
  cure: '腌肉',
  steamMill: '机械加工',
  farm: '耕作',
  tractorFarm: '机械化农田',
  orchard: '果园',
  woodcut: '伐木',
  quarry: '采石',
  handTools: '石木工具',
  forge: '锻造',
  school: '学校',
  renewables: '光伏电站',
  powerStation: '火力电站',
  automation: '自动生产',
}
const output = (recipe: string) =>
  descriptions[recipe] ||
  labels[Object.keys(goodsTable.recipes.find((r) => r.id === recipe)?.outputs || {})[0]!] ||
  recipe
function Pair({
  label,
  value,
  accent = false,
  hint,
}: {
  label: string
  value: string | number
  accent?: boolean
  hint?: string
}) {
  return (
    <div className="kv ec-kv">
      <span>{label}</span>
      <span className={accent ? 'ec-strong' : ''} title={hint ?? String(value)}>
        {value}
      </span>
    </div>
  )
}
function Gauge({ label, value }: { label: string; value: number }) {
  return (
    <div className="ec-gauge">
      <Pair label={label} value={ratio(value)} hint={String(value)} />
      <div className="bar">
        <i style={{ width: Math.max(0, Math.min(value, 1)) * 100 + '%' }} />
      </div>
    </div>
  )
}
function Shares({ entries, values, name, n }: { entries: Row[]; values: Row; name: string; n: number }) {
  const buckets = Object.entries(values || {})
    .filter(([, m]) => m > 0)
    .sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]))
  return (
    <details className="ec-details">
      <summary>
        {name} · {buckets.length} 组
      </summary>
      {buckets.map(([id, size]) => (
        <Pair
          key={id}
          label={id === '0' ? '无信仰' : entries.find((v) => String(v.id) === id)?.name || '已失传'}
          value={number(size) + ' 人 · ' + ratio(size / n)}
        />
      ))}
      {!buckets.length && <p className="muted">此处已无人定居。</p>}
    </details>
  )
}
function Households({ w, s }: Props) {
  const flow = s.yearBalance
  return (
    <div className="ec-body">
      <section>
        <Pair label="当前人口" value={number(s.n) + ' 人'} accent />
        <Pair label="本地承载量" value={number(s.capacity) + ' 人'} />
        <Pair label="住房容量" value={number(Math.floor(s.housing)) + ' 人'} />
        <Pair label="上季净迁徙" value={w.day >= 90 ? signed(s.migration) + ' 人' : '未结算'} />
        {s.migrationReason && <p className="muted">{s.migrationReason}</p>}
        {flow && (
          <details className="ec-details">
            <summary>上个年度的人口变化</summary>
            <Pair label="年初人口" value={number(flow.start)} />
            <Pair label="出生" value={signed(flow.born)} />
            <Pair label="自然死亡" value={signed(-flow.dead)} />
            <Pair label="其他死亡" value={signed(-flow.losses)} />
            <Pair label="迁入 / 迁出" value={number(flow.in) + ' / ' + number(flow.out)} />
            <Pair label="域外迁民" value={signed(flow.external)} />
            <Pair label="年末人口" value={number(flow.end)} accent />
          </details>
        )}
      </section>
      <section>
        <h3>生活与劳动</h3>
        <Gauge label="幸福度" value={s.happiness} />
        <Gauge label="识字率" value={s.literacy} />
        <Gauge label="不满" value={s.unrest} />
        {s.ledger.food && (
          <>
            <Gauge label="口粮满足率" value={s.coverage} />
            <Gauge label="住房维护" value={s.housingService} />
            <Gauge label="教育服务" value={s.schooling} />
            <Gauge label="失业率" value={s.unemployment} />
            <Pair label="服役人数" value={number(s.army)} />
            <Pair label="可用工月" value={amount(s.workSupply)} />
            <Pair label="就业工月" value={amount(s.humanWork)} />
            <Pair label="人均实际收入" value={number(s.realIncome, 3) + ' 篮'} />
            <Pair label="基尼系数" value={s.earned ? number(s.inequality, 4) : '无现金收入'} />
            <p className="muted">一篮含 1 份口粮、0.02 份衣物与 0.012 份住房维护。人均收入按税后现金折算。</p>
          </>
        )}
      </section>
      <section>
        <h3>居民构成</h3>
        {s.groups.map((g) =>
          g.n > 0 ? (
            <details key={g.id} className="ec-details">
              <summary>
                {g.role} · {number(g.n)} 人
              </summary>
              <Pair label="家庭余额" value={amount(g.cash)} />
              <Pair label="就业工月" value={amount(g.labor)} />
              <Pair label="工资" value={amount(g.wages)} />
              <Pair label="分红" value={amount(g.dividend)} />
              <Pair label="运输报酬" value={amount(g.freight)} />
              <Pair label="福利" value={amount(g.subsidy)} />
              <Pair label="税款" value={amount(g.tax)} />
              <Pair label="实收收入" value={amount(g.income)} accent />
              <p className="muted">金额以记账单位计，余额含随养成员权益。</p>
            </details>
          ) : null,
        )}
        <Shares entries={w.cultures} values={s.cultures} name="文化" n={s.n} />
        <Shares entries={w.faiths} values={s.faiths} name="信仰" n={s.n} />
      </section>
    </div>
  )
}
function Journal({ w, s }: Props) {
  const [good, setGood] = useState('food')
  const a = s.ledger[good]
  const latest = Math.floor(w.day / 30) * 30
  const required = good === 'food' ? s.n * 1000 : (goodsTable.monthlyNeeds as Row)[good] * s.n
  const out: Row = Object.fromEntries(
    goodsTable.recipes
      .filter((r) => good in r.outputs)
      .map((r) => [r.id, s.work[r.id]])
      .filter(([, n]) => n),
  )
  const flow = (key: string) => amount(a[key] || 0)
  return (
    <div className="ec-body">
      <section>
        <label className="ec-select">
          商品账本
          <select aria-label="查看商品账本" value={good} onChange={(ev) => setGood(ev.target.value)}>
            {goodsTable.goods.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} · {amount(s.stock[g.id]!)}
              </option>
            ))}
          </select>
        </label>
        <Pair label="可用库存" value={amount(s.stock[good]!)} accent hint={s.stock[good] + ' 千分单位'} />
        {Number.isFinite(required) && <Pair label="每月理论需求" value={amount(required)} />}
        {good === 'food' && s.n > 0 && (
          <Pair label="可供口粮" value={number(s.stock.food! / (1000 * s.n)) + ' 个月'} accent />
        )}
        <Pair label="当前单价" value={number(s.price[good]!) + ' 厘'} />
        {a ? (
          <>
            <h3>{labels[good]}月账</h3>
            <p className="muted">
              第 {latest - 29} 至 {latest} 日，数量按整单位列示。即时干预和季度调拨可改变当前库存。
            </p>
            <Pair label="期初" value={flow('opening')} />
            <Pair label="本地生产" value={'＋' + flow('produced')} />
            <Pair label="进口" value={'＋' + flow('imports')} />
            <Pair label="出口" value={'−' + flow('exports')} />
            <Pair label="中间投入" value={'−' + flow('input')} />
            <Pair label="消费" value={'−' + flow('consumed')} />
            {!!a.free && <Pair label="其中实物配给" value={flow('free')} />}
            {Object.entries({
              military: '军用',
              installed: '安装与建设',
              transport: '运输',
              project: '工程',
            }).map(([k, label]) => (a[k] > 0 ? <Pair key={k} label={label} value={'−' + flow(k)} /> : null))}
            <Pair label="损耗" value={'−' + flow('loss')} />
            <div className="ec-total">
              <Pair label="期末库存" value={flow('closing')} accent />
            </div>
            {good === 'food' && <Gauge label="当月口粮覆盖" value={s.coverage} />}
            {Object.keys(out).length > 0 && (
              <details className="ec-details">
                <summary>来源与工月</summary>
                {Object.keys(out).map((k) => (
                  <Pair key={k} label={output(k)} value={amount(out[k]) + ' 工月'} />
                ))}
              </details>
            )}
            <details className="ec-details">
              <summary>价格如何变化</summary>
              <Pair label="需要" value={flow('needed')} />
              <Pair label="家庭可支付订单" value={flow('payable')} />
              <Pair label="计划储备" value={flow('target')} />
              <Pair label="计价总需求" value={flow('demand')} />
              <Pair label="供应量" value={flow('supply')} />
              <Pair label="月初报价" value={number(a.price) + ' 厘'} />
              <Pair label="下月报价" value={number(a.nextPrice) + ' 厘'} accent />
              <p className="muted">
                缺口相对于供需中较大的一侧计算。调价幅度为缺口比例的 18%，受基价上下限约束。
              </p>
            </details>
          </>
        ) : (
          <p className="muted">
            {latest ? '此商品最近一个月没有流量或库存。' : '首份月账将在第 30 日结算。'}
          </p>
        )}
      </section>
      <section>
        <h3>生产与经营</h3>
        <Pair label="企业周转金" value={amount(s.cash)} />
        <Pair label="开垦农田" value={number(s.farm, 3) + ' 标准格'} />
        <Pair label="本地月粮潜力" value={number(s.productionPotential)} />
        <Gauge label="基础设施" value={s.infra} />
        <Gauge label="污染" value={s.pollution} />
        {latest > 0 && (
          <>
            <Pair label="月度实际增加值" value={number(s.gdp, 3)} />
            <Pair label="月度名义增加值" value={number(s.nominalGdp, 3)} />
            <Pair label="年内实际增加值" value={number(s.yearGdp, 3)} />
            <Pair label="当月工资" value={amount(s.payroll)} />
            <Pair label="当月教育支出" value={amount(s.educationPaid)} />
            <Pair label="当月军饷" value={amount(s.soldierPay)} />
            <Pair label="人口配发" value={amount(s.highWaterCash)} />
            {s.bottleneck && <p className="muted">{s.bottleneck}</p>}
          </>
        )}
      </section>
      {latest > 0 && (
        <section>
          <h3>自动化与电力</h3>
          <Pair label="已安装机器人" value={amount(s.installedRobots)} />
          <Pair label="设备与政策上限" value={amount(s.robotCapacity) + ' 工月'} />
          <Pair label="实际替代工月" value={amount(s.robotWork)} accent />
          <Pair
            label="自动化占比"
            value={
              s.humanWork + s.robotWork > 0 ? ratio(s.robotWork / (s.humanWork + s.robotWork)) : '无工月'
            }
          />
          <Pair label="当月发电" value={amount(s.powerOutput)} />
          <Pair label="机器用电" value={amount(s.robotPower)} />
          <p className="muted">
            每台设备每月最多承担 8 个岗位。每替代一工月需另耗 0.1 单位电力，剩余电力月末清零。
          </p>
        </section>
      )}
    </div>
  )
}
function Trade({ s, w, go }: Props) {
  const [filter, setFilter] = useState('')
  const routes = w.routes.filter((r) => r.a === s.id || r.b === s.id)
  const links = routes
    .map((r) => ({
      r,
      other: w.cities[(r.a === s.id ? r.b : r.a) - 1]!,
      loads: r.shipments.filter((v: Row) => !filter || v.good === filter) as Row[],
    }))
    .filter((v) => !filter || v.loads.length)
    .sort((a, b) => b.r.used - a.r.used || a.r.id - b.r.id)
  const delivered = (sea: boolean) =>
    routes
      .filter((r) => r.sea === sea)
      .reduce(
        (n, r) =>
          n +
          r.shipments.reduce((m: number, v: Row) => m + (v.to === s.id && v.good === 'food' ? v.qty : 0), 0),
        0,
      )
  return (
    <div className="ec-body">
      <section>
        <h3>口粮补给</h3>
        {s.port && (
          <Pair label="港口" value={!s.open ? '人为关闭' : s.blockade ? '战时封锁' : '开放'} accent />
        )}
        {s.ledger.food ? (
          <>
            <Pair label="进口计划" value={amount(s.foodPlan)} />
            <Pair label="海运到货" value={amount(delivered(true))} />
            <Pair label="陆路到货" value={amount(delivered(false))} />
            <Pair label="进口缺口" value={amount(Math.max(0, s.foodPlan - s.foodArrived))} />
            <Pair
              label="计划完成率"
              value={s.foodPlan ? ratio(s.foodArrived / s.foodPlan) : '无计划'}
              accent
            />
            <Pair label="当月进口支出" value={amount(s.importTotal)} />
            <Pair label="当月出口收入" value={amount(s.exportTotal)} />
            <Pair label="周转余额" value={amount(s.cash)} />
          </>
        ) : (
          <p className="muted">首份货单将在第 30 日结算。可先查看当前路线和通行条件。</p>
        )}
      </section>
      <section>
        <label className="ec-select">
          商路与货单
          <select aria-label="按货物筛选商路" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">全部路线</option>
            {goodsTable.goods.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        {links.map(({ r, other, loads }) => (
          <article className="ec-route" key={r.id}>
            <div className="row">
              <span className="muted">{r.sea ? '海路' : '陆路'}</span>
              <button className="link" onClick={() => go('city', other.id)}>
                {other.name}
              </button>
            </div>
            <Pair label="通行状况" value={r.blocked || '畅通'} accent={!!r.blocked} />
            <Pair label="路径成本" value={number(r.cost)} />
            <Pair
              label="共享运量 / 上限"
              value={amount(r.used) + ' / ' + amount(w.day < 30 ? r.baseCap : r.cap)}
            />
            {loads.length === 0 && w.day >= 30 && !r.blocked && (
              <p className="muted">上月无成交。买方须有缺口、余额和有利价差，卖方须有可出售的余货。</p>
            )}
            {loads.map((v: Row, i: number) => (
              <details key={i} className="ec-details">
                <summary>
                  {v.to === s.id ? '进口' : '出口'}
                  {labels[v.good]} · {amount(v.qty)}
                </summary>
                <Pair label="货值" value={amount(v.amount)} />
                <Pair label="运费" value={amount(v.shipping)} />
                <Pair label="关税" value={amount(v.tariff)} />
                <Pair label="买方支付" value={amount(v.total)} accent />
              </details>
            ))}
          </article>
        ))}
        {!links.length && <p className="muted">{filter ? '没有该货品的成交记录。' : '暂无连通商路。'}</p>}
      </section>
    </div>
  )
}
export default function Ledger(props: Props) {
  return props.tab === '经济' ? (
    <Journal {...props} />
  ) : props.tab === '贸易' ? (
    <Trade {...props} />
  ) : (
    <Households {...props} />
  )
}
