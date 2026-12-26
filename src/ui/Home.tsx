import { useState, useEffect } from 'react'
import {
  ArrowRight,
  BookOpen,
  ChevronRight,
  Dices,
  FlaskConical,
  Globe2,
  Landmark,
  Layers,
  LibraryBig,
  Settings2,
  GitBranch,
  ArrowLeft,
  Sunrise,
  Waves,
  Factory,
  FolderOpen,
} from 'lucide-react'
import Atlas from '../map/Atlas'
import { config, worlds, inputs, date, frozen, fromLink } from '../sim/config'
import { build, useSim, line, list, report, generatePreview, start, labels, panel, num } from '../store'
import type { World, Row, Config } from '../sim/state'
import mark from '../mark.svg'

export function Compass() {
  return (
    <svg viewBox="-110 -110 220 220" className="compass" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.1">
        {[39, 61, 64, 78, 81].map((r) => (
          <circle r={r} key={r} />
        ))}
        {Array.from({ length: 96 }, (_, i) => (
          <path key={i} transform={'rotate(' + i * 3.75 + ')'} d={'M0 -78V-' + (i % 4 ? 74 : 66)} />
        ))}
        {Array.from({ length: 16 }, (_, i) => (
          <g key={i} transform={'rotate(' + 22.5 * i + ')'}>
            <path d={'M0 -' + (i % 2 ? 39 : i % 4 ? 66 : 87) + 'L-10 0H10Z'} fill="#eace8f" />
            <path d={'M0 -' + (i % 2 ? 39 : i % 4 ? 66 : 87) + 'L10 0H0Z'} fill="#24494b" />
          </g>
        ))}
        <circle r="9" fill="#173c3e" />
        <circle r="4" fill="currentColor" />
      </g>
      {['北', '东', '南', '西'].map((d, i) => (
        <text
          key={d}
          textAnchor="middle"
          x={[0, 99, 0, -99][i]}
          y={[-93, 6, 104, 6][i]}
          fill="currentColor"
          fontSize="14"
        >
          {d}
        </text>
      ))}
    </svg>
  )
}
const desc: Row = {
  river: '六处火光，一片河谷。看青汊从采集走向农耕，建立第一个国家。',
  dawn: '五十个部落，散居六块大陆。从石刃与火塘开始，写下万年兴衰。',
  strait: '四国隔海相望。封锁一座港口，观察粮价与迁徙的变化。',
  machine: '机器进入工厂。调整福利与分配，看看谁能分享自动化的收益。',
}
export function Theatres({ choose }: { choose: (preset: string) => void }) {
  return (
    <div className="theatres">
      {['river', 'dawn', 'strait', 'machine'].map((id, i) => {
        const p = worlds.presets.find((p) => p.id === id)!,
          Icon = [Sunrise, Globe2, Waves, Factory][i]!
        return (
          <button key={id} onClick={() => choose(id)}>
            <div className="row gold">
              <Icon size={26} />
              <small>
                {p.startYear < 0 ? '公元前 ' : ''}
                {Math.abs(p.startYear)} 年
              </small>
            </div>
            <h2>{p.name}</h2>
            <p>{desc[id]}</p>
            <span className="link">
              进入剧场 <ArrowRight size={16} />
            </span>
          </button>
        )
      })}
    </div>
  )
}
export function Home({ custom, options }: { custom: (c: Config) => void; options: Row }) {
  const books = useSim((s) => s.books),
    b = books[0]
  const [map, show] = useState<World>()
  useEffect(() => {
    list().catch(report)
    if (location.hash.startsWith('#g=')) {
      try {
        custom(fromLink(location.hash))
        return
      } catch (e) {
        report(e)
      }
    }
    return generatePreview(config('strait'), (v, e) => (e ? report(e) : show(v)))
  }, [])
  const resume = (tab = '') => (b ? start('OPEN', { id: b.id }, tab) : panel('empty'))
  return (
    <main className="home">
      <div className="scene">
        {map && (
          <Atlas
            w={map}
            layer="political"
            overlays={['routes', 'cities']}
            selected={0}
            onSelect={() => {}}
            preview
            canvasOnly={options.canvas}
          />
        )}
      </div>
      <div className="shade" />
      <div className="brassFrame" />
      <Compass />
      <div className="homeContent">
        <div className="edition">
          <img src={mark} />
          文明演化模拟器
        </div>
        <h1>万年志</h1>
        <div className="genesis">
          <i />
          GENESIS
          <i />
        </div>
        <p className="verse">从一簇火，到万家灯火。</p>
        <div className="startButtons">
          <button className="primary" onClick={() => (b ? resume() : start('NEW', { config: config() }))}>
            <span>
              {b ? '继续 · ' + b.title : '开始观察 · 河湾初火'}
              {b && (
                <small>
                  {line(b).name}　{date(b.startYear, line(b).head.day)}
                </small>
              )}
            </span>
            <ArrowRight />
          </button>
          {b && <small className="muted">上次保存　{new Date(b.time).toLocaleString('zh-CN')}</small>}
          <button onClick={() => custom(config('dawn'))}>
            <Globe2 />
            自定义世界
            <ChevronRight />
          </button>
          <button onClick={() => panel('theatres')}>
            <Layers />
            选择剧场
            <ChevronRight />
          </button>
        </div>
        <div className="homeLinks">
          <button onClick={() => panel('load')}>
            <FolderOpen />
            读取 / 导入
          </button>
          <button onClick={() => resume('museum')}>
            <Landmark />
            历史博物馆
          </button>
          <button onClick={() => resume('branches')}>
            <GitBranch />
            平行世界
          </button>
          <button onClick={() => resume('test')}>
            <FlaskConical />
            对照实验
          </button>
          <button onClick={() => panel('guide')}>
            <BookOpen />
            游玩指南
          </button>
          <button onClick={() => panel('settings')}>
            <Settings2 />
            设置
          </button>
        </div>
        <small className="editionNo">万年志　·　第一卷　 /　{build.slice(0, 7)}</small>
      </div>
      <div className="caption">
        <span>图一</span>海峡两岸　<small>创世地图预览　·　种子 4125</small>
      </div>
    </main>
  )
}
const tips: Row = {
  seed: '地形、资源与全部抽样的起点',
  ocean: '地图中海水覆盖的比例',
  landmasses: '分离的大陆主核数量',
  meanTemp: '影响作物产量和可定居区域',
  resourceScale: '矿藏储量和林地容量的倍数',
  founders: '相互独立的开局势力数',
  initialPeople: '平均分配，每个部落至少 50 人',
  lifespan: '人物寿限与自然死亡率下界',
  renewal: '林木存量的恢复速度',
  fertilityScale: '年度出生率的倍数',
  aggression: '进攻决策权重，零会阻止主动宣战',
  researchRate: '本地研发点数的倍率',
  diffusion: '通过接触获得的知识进度',
  disasters: '每季度流域灾害的发生频率',
}
export function Field({ k, v, change, def }: { k: string; v: any; change: (v: any) => void; def?: any }) {
  if (typeof v === 'boolean')
    return (
      <label className="kv">
        {labels[k]}
        <input type="checkbox" checked={v} onChange={(e) => change(e.target.checked)} />
      </label>
    )
  const [min, max, step] = (worlds.limits as Row)[k] || [0, 1, 0.01]
  return (
    <div className="field">
      <label className="kv">
        {labels[k]}
        <input
          aria-label={labels[k]}
          type="number"
          min={min}
          max={max}
          step={step}
          value={Number.isNaN(v) ? '' : v}
          onChange={(e) => change(e.target.valueAsNumber)}
        />
      </label>
      {max <= 200 && (
        <input
          type="range"
          aria-label={labels[k] + '滑杆'}
          min={min}
          max={max}
          step={step}
          value={Number.isFinite(v) ? v : min}
          onChange={(e) => change(+e.target.value)}
        />
      )}
      <small className="muted">
        {tips[k]}
        {def != null ? ' · 默认 ' + def : ''}
      </small>
    </div>
  )
}
export function Genesis({ initial, back, options }: { initial: Config; back: () => void; options: Row }) {
  const [c, set] = useState(initial),
    [prev, undo] = useState<number>(),
    [v, preview] = useState<World>(),
    [error, err] = useState(''),
    [wait, pending] = useState(true)
  const def = config(c.preset),
    free = c.preset === 'dawn',
    edit = (k: string, v: any) => set({ ...c, [k]: v })
  useEffect(() => {
    let stop: (() => void) | undefined
    pending(true)
    err('')
    const timer = setTimeout(() => {
      try {
        const checked = config(c.preset, inputs(c))
        stop = generatePreview(checked, (w, e) => {
          if (e) err(e)
          else preview(w)
          pending(false)
        })
      } catch (e) {
        err(String(e))
        pending(false)
      }
    }, 260)
    return () => {
      clearTimeout(timer)
      stop?.()
    }
  }, [c])
  const fields = (str: string) =>
    str
      .split(' ')
      .filter((k) => free || !frozen.includes(k))
      .map((k) => <Field k={k} key={k} v={c[k]} def={def[k]} change={(v) => edit(k, v)} />)
  return (
    <main className="creator">
      <section className="design">
        <header className="row">
          <button className="icon" onClick={back} aria-label="返回首页">
            <ArrowLeft />
          </button>
          <h2>创造世界</h2>
        </header>
        <div className="scroll stack">
          <select
            aria-label="剧场预设"
            value={c.preset}
            onChange={(e) => {
              set(config(e.target.value))
              undo(undefined)
            }}
          >
            {worlds.presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <p className="muted">{desc[c.preset]}</p>
          {fields('seed')}
          <div className="row">
            <button
              onClick={() => {
                undo(c.seed)
                edit('seed', crypto.getRandomValues(new Uint32Array(1))[0])
              }}
            >
              <Dices />
              换种子
            </button>
            {prev != null && (
              <button
                onClick={() => {
                  edit('seed', prev)
                  undo(undefined)
                }}
              >
                撤回
              </button>
            )}
          </div>
          <details open={free}>
            <summary>地理与资源</summary>
            {free ? (
              <label className="kv">
                地图尺寸
                <select value={c.size} onChange={(e) => edit('size', e.target.value)}>
                  {Object.entries(worlds.sizes).map(([id, v]) => (
                    <option key={id} value={id}>
                      {v.join(' × ')}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p>本剧场固定地形结构与开局规模</p>
            )}
            {c.size === 'large' && <p className="warn">大图生成、回看和存档开销更高。手机建议选择小图。</p>}
            {fields('landmasses ocean meanTemp resourceScale')}
          </details>
          <details>
            <summary>初始社会</summary>
            <p>
              {date(c.startYear, 1)} · {num(c.initialPeople)} 人 · {c.founders} 个势力
            </p>
            {fields('initialPeople founders lifespan fertilityScale')}
          </details>
          <details>
            <summary>演化规则</summary>
            {fields('researchRate aggression disasters diffusion renewal warAllowed')}
          </details>
        </div>
        <footer>
          {error && (
            <p role="alert" className="warn">
              {error}
            </p>
          )}
          <div className="row">
            <button onClick={() => set(def)}>恢复预设</button>
            <button
              className="primary"
              disabled={wait || !!error || !v}
              onClick={() => start('NEW', { config: c })}
            >
              创世 <ArrowRight />
            </button>
          </div>
        </footer>
      </section>
      <section className="mapArea">
        {v && (
          <Atlas
            w={v}
            layer="terrain"
            overlays={['cities', 'rivers']}
            selected={0}
            onSelect={() => {}}
            compact
            canvasOnly={options.canvas}
          />
        )}
        <div className="previewStamp">
          {wait
            ? '正在生成地形、流域和聚落…'
            : error
              ? '等待修正参数'
              : v &&
                v.map.width +
                  ' × ' +
                  v.map.height +
                  '　·　' +
                  v.cities.length +
                  ' 个聚落　·　' +
                  num(c.initialPeople) +
                  ' 人'}
        </div>
      </section>
    </main>
  )
}
