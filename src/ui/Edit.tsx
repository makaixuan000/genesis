import { useState, useEffect } from 'react'
import { Pencil, Undo2, X, Check } from 'lucide-react'
import type { World, Row } from '../sim/state'
import { tech, economy, worldKeys, policyKeys, cursor } from '../sim/config'
import { headwaters } from '../sim/geo'
import { systems } from '../sim/social/common'
import { Field } from './Home'
import { labels, send, report, toast, num } from '../store'
export const actionNames: Row = {
  weather: '调整天气',
  port: '港口通行',
  world: '世界规则',
  policy: '国家政策',
  regime: '政治制度',
  finance: '国库注资与回收',
  redistribute: '家庭现金均分',
  stock: '调拨库存',
  grant: '授予技术',
  pact: '外交与战争',
  terrain: '地形笔刷',
  seaLevel: '升降海平面',
  disaster: '引发灾害',
  people: '迁入或迁出人口',
  found: '建立新部落',
  split: '地区独立',
  merge: '合并国家',
  dissolve: '解散与自治',
  person: '人物属性',
  'effect.end': '解除持续效果',
  'rule.add': '安装自动规则',
  'rule.toggle': '开关规则',
  'rule.remove': '移除规则',
  mark: '标记年鉴',
}
const tools: Row = {
  lift: '抬升地形',
  lower: '降低地形',
  land: '填海',
  sea: '海侵',
  river: '开河',
  forest: '补林',
  fertility: '土壤肥力',
  ore: '增加矿藏',
}
export function runs(tiles: number[], width: number) {
  const out: number[][] = []
  for (const i of [...new Set(tiles)].sort((a, b) => a - b)) {
    const last = out.at(-1)
    if (last && i % width && last[0]! + last[1]! === i) last[1] = last[1]! + 1
    else out.push([i, 1])
  }
  return out
}
export function Edit({
  w,
  city,
  tile,
  close,
  brush,
  paint,
  tiles,
  undo,
  clear,
  op: initial,
  person,
}: {
  w: World
  city: number
  tile: number
  close: () => void
  brush: Row
  paint: (r: Row) => void
  tiles: number[]
  undo: () => void
  clear: () => void
  op: string
  person?: number
}) {
  const s = w.cities[city - 1] || w.cities[0]!,
    p = w.polities[s.polity - 1]!,
    region = w.map.region[tile] || s.region
  const [op, choose] = useState(initial),
    [k, key] = useState(''),
    [data, set] = useState<Row>({}),
    [json, draft] = useState(''),
    [preview, show] = useState<Row>(),
    [working, busy] = useState(false),
    [queue, add] = useState<Row[]>([]),
    [advanced, adv] = useState(false)
  const field = (name: string, value: any) => {
    show(undefined)
    set({ ...data, [name]: value })
  }
  const [script, scripted] = useState(
    JSON.stringify(
      {
        when: { kind: 'every', days: 30, anchor: w.day },
        do: [{ op: 'finance', polity: p.id, deltaMills: 1000 }],
        cooldown: 30,
        limit: 1,
      },
      null,
      2,
    ),
  )
  useEffect(() => {
    show(undefined)
    draft('')
    set({})
    key('')
    adv(false)
    if (!['terrain', 'weather', 'disaster', 'split', 'found'].includes(op)) paint({})
  }, [op, city])
  useEffect(() => {
    show(undefined)
  }, [tiles.join(','), tile])
  const area: number[] = tiles.length
    ? [...new Set<number>(tiles.map((i) => w.map.region[i]).filter(Boolean))]
    : [region]
  const fields =
    op === 'policy'
      ? policyKeys
      : op === 'world'
        ? worldKeys
        : ['intellect', 'military', 'administration', 'diplomacy', 'ambition', 'integrity', 'lifespan']
  const id = k || fields[0]!
  const who = w.people[(person || p.leader) - 1]
  const subject = op === 'policy' ? p.policy : op === 'world' ? w.rules : who || {}
  const v = data.v ?? subject[id]
  const tool = data.tool || 'lift',
    activeRule = w.auto.find((r) => r.id === Number(data.rule)) || w.auto[0]
  const territory = w.polities.filter((o) => o.id !== p.id && o.dead == null)
  const days = data.days ?? (op === 'port' ? 360 : 720),
    target = Number(data.target ?? territory[0]?.id)
  const build = (): Row => {
    const polity = p.id,
      settlement = s.id,
      regionIds = data.upper ? headwaters(w, s.region) : area
    const out = { op }
    switch (op) {
      case 'weather':
        return {
          op,
          regionIds,
          rainFactor: data.rain ?? 0.25,
          ...(data.temp ? { tempDelta: data.temp } : {}),
          days,
        }
      case 'port':
        return { op, settlement, open: data.open ?? false, ...(days ? { days } : {}) }
      case 'world':
        return { op, set: { [id]: v } }
      case 'person':
        return { op, personId: who?.id, set: { [id]: v } }
      case 'policy':
        return { op, polity, set: { [id]: v }, ...(data.lock ? (days ? { days } : { lock: true }) : {}) }
      case 'regime':
        return { op, polity, system: data.system || 'crown', grantPrerequisites: !!data.grant }
      case 'finance':
        return { op, polity, deltaMills: data.sum ?? 1000 }
      case 'stock':
        return { op, settlement, good: data.good || 'food', qty: data.qty ?? 100000 }
      case 'redistribute':
        return { op, polity, strength: data.strength ?? 1 }
      case 'grant':
        return { op, polity, techId: data.tech || 'agriculture', includeAncestors: !!data.grant }
      case 'pact':
        return { op, a: polity, b: target, kind: data.kind || 'establishTrade' }
      case 'disaster':
        return { op, kind: data.disaster || 'drought', strength: data.strength ?? 1, regionIds, days }
      case 'terrain':
        return {
          op,
          tool,
          value: data.value ?? (['forest', 'fertility'].includes(tool) ? 0.9 : 100),
          runs: runs(tiles.length ? tiles : [tile], w.map.width),
          relocation: data.move ? 'move' : 'reject',
          ...(tool === 'ore' ? { good: data.ore || 'ironOre' } : {}),
        }
      case 'seaLevel':
        return { op, value: data.value ?? 1, relocation: data.move ? 'move' : 'reject' }
      case 'people':
        return { op, settlement, delta: data.n ?? 100 }
      case 'found':
        return {
          op,
          targetTile: tiles[0] ?? tile,
          n: data.n ?? 100,
          name: data.name || '新溪营地',
          ...(data.source ? { source: settlement } : {}),
        }
      case 'split':
        return { op, polity, regions: area }
      case 'merge':
        return { op, polity, into: target }
      case 'dissolve':
        return { op, polity, disposition: 'autonomy' }
      case 'effect.end':
        return { op, effectId: Number(data.effect ?? w.effects[0]?.id) }
      case 'rule.add':
        return { op, rule: JSON.parse(script) }
      case 'rule.toggle':
        return { op, ruleId: activeRule?.id, enabled: !activeRule?.enabled }
      case 'rule.remove':
        return { op, ruleId: activeRule?.id }
      case 'mark':
        return { op, name: data.name || '历史时刻' }
      default:
        return out
    }
  }
  function input(name: string, label: string, def: number, min?: number, max?: number, step = 1) {
    return (
      <label className="kv">
        {label}
        <input
          type="number"
          min={min}
          max={max}
          step={step}
          value={Number.isNaN(data[name]) ? '' : (data[name] ?? def)}
          onChange={(e) => field(name, e.target.valueAsNumber)}
        />
      </label>
    )
  }
  function toggle(name: string, label: string) {
    return (
      <label className="kv">
        {label}
        <input type="checkbox" checked={!!data[name]} onChange={(e) => field(name, e.target.checked)} />
      </label>
    )
  }
  function select(name: string, options: Row, def?: string) {
    return (
      <select
        aria-label={name}
        value={data[name] ?? def ?? Object.keys(options)[0]}
        onChange={(e) => field(name, e.target.value)}
      >
        {Object.entries(options).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
    )
  }
  const enumVals: Row = {
    ownership: { private: '私人', shared: '共有', public: '公有' },
    stance: { balanced: '平衡', peace: '和平', expansion: '扩张' },
  }
  async function submit(commit = false) {
    if (working) return
    busy(true)
    try {
      if (commit && preview) {
        await send('APPLY', { at: cursor(w), changes: preview.changes, root: preview.root })
        close()
        toast('已提交。可在「历史」从修改前创建分支。')
      } else
        show(
          await send('PREVIEW', {
            at: cursor(w),
            changes: advanced ? JSON.parse(json) : [...queue, build()],
          }),
        )
    } catch (e) {
      report(e)
    } finally {
      busy(false)
    }
  }
  return (
    <div className="editor contents">
      <header>
        <div>
          <small className="muted">第 {w.day} 日 · 已暂停</small>
          <h2>干预世界</h2>
        </div>
        <button className="icon" aria-label="取消干预" onClick={close}>
          <X />
        </button>
      </header>
      <div className="scroll stack">
        <p className="gold">
          {p.name} / {s.name}　·　区域 {region}
        </p>
        {preview ? (
          <>
            <h3>确认直接变化</h3>
            {preview.events.map((e: Row) => (
              <div className="notice" key={e.id}>
                <strong>{actionNames[e.op] || e.nameAtTime || '连带变化'}</strong>
                <p>{typeof e.reason === 'string' ? e.reason : ''}</p>
                {e.after?.regionIds && (
                  <p>
                    影响 {e.after.regionIds.length} 个区域，持续 {e.after.days} 日
                  </p>
                )}
                <pre>
                  {JSON.stringify(e.before)} →{' '}
                  {JSON.stringify(
                    e.after,
                    (k, v) => (Array.isArray(v) && v.length > 10 ? '共 ' + v.length + ' 项' : v),
                    2,
                  )}
                </pre>
              </div>
            ))}
            {['pop', 'treasury', 'stock', 'states', 'bands', 'tech'].map((k, i) => (
              <div className="kv" key={k}>
                <span>{['人口', '国库', '口粮', '国家', '部落', '技术总数'][i]}</span>
                <b>
                  {num(preview.before[k], 3)} → {num(preview.after[k], 3)}
                </b>
              </div>
            ))}
            <p className="muted">
              修改将记录在本日第 {w.seq + 1} 笔。持续效果从下一日开始。后续演化取决于实际供需和各方决策。
            </p>
          </>
        ) : (
          <>
            <select aria-label="干预类型" value={op} onChange={(e) => choose(e.target.value)}>
              {Object.entries(actionNames).map(([k, n]) => (
                <option value={k} key={k}>
                  {n}
                </option>
              ))}
            </select>
            {advanced ? (
              <label>
                指令数组 · 最多 64 笔
                <textarea rows={16} value={json} onChange={(e) => draft(e.target.value)} />
              </label>
            ) : (
              <>
                {['terrain', 'weather', 'disaster', 'split', 'found'].includes(op) && (
                  <>
                    <div className="row wrap">
                      <button onClick={() => paint(brush.radius ? {} : { radius: 1, tool: 'circle' })}>
                        <Pencil />
                        {brush.radius ? '结束刷选' : '在地图刷选'}
                      </button>
                      <button onClick={undo} aria-label="撤回笔触">
                        <Undo2 />
                      </button>
                      <button onClick={clear}>清除</button>
                    </div>
                    {brush.radius && (
                      <>
                        <select
                          aria-label="画笔"
                          value={brush.tool}
                          onChange={(e) => paint({ ...brush, tool: e.target.value })}
                        >
                          <option value="circle">圆笔</option>
                          <option value="rect">矩形</option>
                          <option value="erase">橡皮</option>
                        </select>
                        <label>
                          半径 {brush.radius} 格
                          <input
                            type="range"
                            min="1"
                            max="20"
                            value={brush.radius}
                            onChange={(e) => paint({ ...brush, radius: +e.target.value })}
                          />
                        </label>
                      </>
                    )}
                    <small>
                      {tiles.length
                        ? '选中 ' + tiles.length + ' 格 / ' + area.length + ' 区'
                        : '默认当前地块或所在区域'}
                    </small>
                  </>
                )}
                {op === 'weather' && (
                  <>
                    {toggle('upper', '上游少雨 · 整个上游流域')}
                    {data.upper && <small>{headwaters(w, s.region).length} 个汇流区</small>}
                    {input('rain', '降水倍数', 0.25, 0, 4, 0.05)}
                    {input('temp', '温差 °C', 0, -20, 20, 0.5)}
                    <small>情景参数。雨量 0.25 为原来的 25%。</small>
                  </>
                )}
                {op === 'port' && (
                  <>
                    {toggle('open', '允许海运')}
                    <p>{s.port ? '关闭只阻断海运，陆路仍可通行。' : '此地没有港口，请先选择港口。'}</p>
                  </>
                )}
                {['world', 'policy', 'person'].includes(op) && (
                  <>
                    <select
                      aria-label="修改字段"
                      value={id}
                      onChange={(e) => {
                        key(e.target.value)
                        field('v', undefined)
                      }}
                    >
                      {fields.map((k) => (
                        <option key={k} value={k}>
                          {labels[k]}
                        </option>
                      ))}
                    </select>
                    <small>当前值　{String(subject[id] ?? '—')}</small>
                    {op === 'person' ? (
                      <>
                        {who?.name}
                        {input('v', labels[id], v, 0, id === 'lifespan' ? 150 : 100)}
                      </>
                    ) : enumVals[id] ? (
                      select('v', enumVals[id], v)
                    ) : (
                      <Field k={id} v={v} change={(v) => field('v', v)} />
                    )}
                    {op === 'policy' && toggle('lock', '锁定政策')}
                  </>
                )}
                {op === 'finance' && (
                  <>
                    <p>国库现有 {num(p.treasury)} 厘</p>
                    {input('sum', '增减额（厘）', 1000)}
                  </>
                )}
                {op === 'redistribute' && (
                  <>
                    {input('strength', '均分强度', 1, 0, 1, 0.05)}
                    <p>仅调配家庭现金，债务与设施不变。</p>
                  </>
                )}
                {op === 'stock' && (
                  <>
                    {select('good', Object.fromEntries(economy.goods.map((g) => [g.id, g.name])))}
                    {input('qty', '千分单位', 100000)}
                  </>
                )}
                {op === 'grant' &&
                  select(
                    'tech',
                    Object.fromEntries(
                      tech.nodes.map((n) => [n.id, n.name + (p.tech.includes(n.id) ? ' · 已知' : '')]),
                    ),
                    'agriculture',
                  )}
                {op === 'regime' && select('system', systems, 'crown')}
                {['grant', 'regime'].includes(op) && toggle('grant', '同时补齐必要技术')}
                {op === 'pact' &&
                  select('kind', {
                    establishTrade: '通商',
                    alliance: '防约',
                    embargo: '禁运',
                    peace: '和平',
                    war: '宣战',
                    cancel: '解约',
                  })}
                {['pact', 'merge'].includes(op) &&
                  (territory.length ? (
                    select('target', Object.fromEntries(territory.map((o) => [o.id, o.name])))
                  ) : (
                    <p>没有其他势力</p>
                  ))}
                {op === 'dissolve' && <p>解散当前政体，各地自治。</p>}
                {op === 'disaster' && (
                  <>
                    {select('disaster', { drought: '干旱', fire: '山火', flood: '洪水' })}
                    {input('strength', '强度', 1, 0, 1, 0.05)}
                  </>
                )}
                {op === 'terrain' && select('tool', tools)}
                {op === 'terrain' &&
                  tool === 'ore' &&
                  select('ore', { ironOre: '铁矿', coal: '煤', oil: '原油', copper: '铜' })}
                {['terrain', 'seaLevel'].includes(op) && (
                  <>
                    {['forest', 'fertility'].includes(tool)
                      ? input('value', '覆盖或肥力', 0.9, 0, 1, 0.05)
                      : input('value', tool === 'ore' ? '矿量' : '调整量（米）', op === 'seaLevel' ? 1 : 100)}
                    {toggle('move', '迁往安全地带')}
                  </>
                )}
                {['people', 'found'].includes(op) && input('n', op === 'people' ? '人数增减' : '人数', 100)}
                {['found', 'mark'].includes(op) && (
                  <input
                    placeholder="名称"
                    maxLength={30}
                    value={data.name || ''}
                    onChange={(e) => field('name', e.target.value)}
                  />
                )}
                {op === 'found' && toggle('source', '从当前聚落迁出')}
                {op === 'effect.end' &&
                  select(
                    'effect',
                    Object.fromEntries(
                      w.effects.map((e) => [
                        e.id,
                        actionNames[e.op] + ' · ' + (e.until ? '至第 ' + e.until + ' 日' : '长期'),
                      ]),
                    ),
                  )}
                {op === 'rule.add' && (
                  <>
                    <p>声明式规则 · 默认每 30 日给当前政体注资 1,000 厘，共一次。</p>
                    <textarea
                      aria-label="规则 JSON"
                      rows={13}
                      value={script}
                      onChange={(e) => scripted(e.target.value)}
                    />
                  </>
                )}
                {['rule.toggle', 'rule.remove'].includes(op) &&
                  select(
                    'rule',
                    Object.fromEntries(
                      w.auto.map((r) => [r.id, '规则 ' + r.id + ' · ' + (r.enabled ? '启用' : '暂停')]),
                    ),
                  )}
                {(['weather', 'port', 'disaster'].includes(op) || (op === 'policy' && data.lock)) &&
                  input('days', '持续日数', days, 0, 3600000)}
                {w.auto.map((r) => (
                  <small key={r.id}>
                    规则 {r.id} · {r.enabled ? '启用' : '停用'} · 已执行 {r.count}/{r.limit} 次　{r.error}
                  </small>
                ))}
                {queue.length > 0 && (
                  <p>
                    待执行 {queue.length} 条 <button onClick={() => add([])}>清空批次</button>
                  </p>
                )}
                <button
                  onClick={() => {
                    try {
                      add([...queue, build()])
                      toast('已入列，请选择下一项干预')
                    } catch (e) {
                      report(e)
                    }
                  }}
                >
                  加入批次
                </button>
              </>
            )}
            <button
              className="link"
              onClick={() => {
                try {
                  if (!advanced) draft(JSON.stringify([...queue, build()], null, 2))
                  adv(!advanced)
                } catch (e) {
                  report(e)
                }
              }}
            >
              {advanced ? '返回表单' : '高级 · 编辑指令 JSON'}
            </button>
          </>
        )}
      </div>
      <footer className="row">
        <button onClick={() => (preview ? show(undefined) : close())}>{preview ? '取消预览' : '取消'}</button>
        <button className="primary" disabled={working} onClick={() => submit(!!preview)}>
          <Check />
          {working ? '校验中' : preview ? '确认提交' : '预览变化'}
        </button>
      </footer>
    </div>
  )
}
