import { Component, useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Clock3,
  Ellipsis,
  FastForward,
  GitBranch,
  History,
  House,
  Layers,
  Menu,
  Pause,
  Play,
  Save,
  Search as Magnify,
  Settings2,
  Share2,
  X,
  AlarmClock,
  Globe2,
  BookOpen,
  Star,
  Flag,
} from 'lucide-react'
import {
  useSim,
  send,
  fire,
  report,
  toast,
  pref,
  remember,
  list,
  set,
  get,
  action,
  panel,
  cancel,
  layerNames,
  line,
  at,
  start,
  num,
  build,
} from './store'
import Atlas, { type Camera } from './map/Atlas'
import { type Row, type World, type Config } from './sim/state'
import { date, config, worlds, economy, cmp } from './sim/config'
import { Home, Theatres, Genesis } from './ui/Home'
import { Dialog, Settings, Guide, Archive, Share } from './ui/Shared'
import { Inspector, eventName, Search, type Target, type Go } from './ui/Inspect'
import { Edit } from './ui/Edit'
import Museum from './ui/Museum'
import Experiments from './ui/Experiments'
import Stops from './ui/Stops'
import { Branches, DatePane, seqAt, journal, type Seek } from './ui/Timeline'
import mark from './mark.svg'
import './style.css'
class Boundary extends Component<{ children: ReactNode }, { error: string }> {
  state = { error: '' }
  static getDerivedStateFromError(e: Error) {
    return { error: e.message }
  }
  render() {
    return this.state.error ? (
      <div className="fallback">
        <h2>画面未能正常显示</h2>
        <p>{this.state.error}</p>
        <button
          onClick={() => {
            remember('options', { ...pref('options', {}), canvas: true })
            location.reload()
          }}
        >
          用二维地图重新打开
        </button>
      </div>
    ) : (
      this.props.children
    )
  }
}
const names: Row = {
  events: '事件年鉴',
  load: '存档与导入',
  theatres: '选择剧场',
  settings: '设置',
  guide: '游玩指南',
  empty: '历史尚未开始',
  test: '对照实验',
  search: '搜索与关注',
  branches: '平行世界',
  share: '分享世界',
  museum: '历史博物馆',
  stops: '暂停条件',
  history: '回看历史',
  date: '到指定日',
  menu: '世界菜单',
  more: '时间控制',
  layers: '地图图层',
}
const speeds = worlds.daysPerSecond.slice(1),
  short = (v: any) => (v === 'max' ? '极速' : v)
function Game({ w, options }: { w: World; options: Row }) {
  const {
      book: current,
      running,
      progress,
      actual,
      history,
      readOnly,
      temporary,
      head,
      reason,
      saving,
      panel: mode,
    } = useSim(),
    book = current!,
    l = line(book)
  const memory = pref('view' + book.id, {}),
    [target, select] = useState<Target | undefined>(memory.target || { type: 'city', id: 1 }),
    [back, stack] = useState<Target[]>([]),
    [tab, change] = useState('概览')
  const [focus, locate] = useState<{ tile: number; zoom?: number }>(),
    [camera, move] = useState<Camera | undefined>(memory.camera),
    cam = useRef<Camera | undefined>(memory.camera)
  const [follow, pins] = useState<string[]>(memory.follow || []),
    [layer, choose] = useState<string>(memory.layer || 'political'),
    [overlays, overlay] = useState<string[]>(memory.overlays || ['cities', 'routes']),
    [measure, scale] = useState(''),
    [goods, filter] = useState('')
  const [speed, rate] = useState<any>(30),
    [stops, conditions] = useState<Row[]>(memory.stops || []),
    [all, and] = useState(!!memory.all),
    [editor, edit] = useState(''),
    [brush, paint] = useState<Row>({}),
    [strokes, draw] = useState<number[][]>([]),
    [height, resize] = useState(1),
    [skip, hide] = useState(!!memory.skip),
    [archived, event] = useState<Row>()
  const [scrub, drag] = useState<number>(),
    [playing, replay] = useState(false)
  const past = useRef<Row | undefined>(undefined),
    seq = useRef(0)
  const c =
    target?.type === 'city'
      ? w.cities[target.id - 1]
      : target?.type === 'polity'
        ? w.cities[(w.polities[target.id - 1]?.capital ?? 0) - 1]
        : target?.type === 'person'
          ? w.cities[(w.polities[(w.people[target.id - 1]?.polity || 0) - 1]?.capital || 0) - 1]
          : undefined
  const city = c?.id || 1,
    tile = target?.type === 'tile' ? target.id : (c || w.cities[0]!).tile
  const lock = history || readOnly
  const closeEdit = () => {
    edit('')
    paint({})
    draw([])
  }
  const ask = () => {
    if (editor && !confirm('丢弃未提交的干预草稿？')) return false
    closeEdit()
    return true
  }
  const close = () => panel('')
  function open(id: string) {
    if (!ask()) return
    if (running) {
      send('PAUSE')
        .then(() => panel(id))
        .catch(report)
      return
    }
    panel(id)
  }
  function selectTarget(t: Target | undefined, push = true) {
    if (t && push && target) stack((a) => [...a.slice(-12), target])
    else if (!t) stack([])
    select(t)
    change('概览')
    resize(1)
  }
  const go: Go = (type, id) => {
    close()
    if (type === 'event' && !w.events.some((e) => e.id === id))
      send('YEARBOOK').then((r) => event(r.events.find((e: Row) => e.id === id)))
    selectTarget({ type, id })
    const sid =
      type === 'city'
        ? id
        : type === 'polity'
          ? w.polities[id - 1]?.capital
          : type === 'person'
            ? w.polities[(w.people[id - 1]?.polity || 0) - 1]?.capital
            : w.events.find((e) => e.id === id)?.settlement
    const dest = w.cities[(sid || 0) - 1]
    if (dest) locate({ tile: dest.tile, zoom: Math.max(3, cam.current?.z || 0) })
  }
  const intervene = async (op = '') => {
    if (lock) {
      open('history')
      return
    }
    if (running) await send('PAUSE')
    edit(
      op ||
        (target?.type === 'person'
          ? 'person'
          : w.preset === 'strait' && c?.port
            ? 'port'
            : target?.type === 'polity'
              ? 'policy'
              : target?.type === 'tile'
                ? 'terrain'
                : 'weather'),
    )
    resize(2)
    close()
  }
  const seek: Seek = async (day, idx, branch) => {
    if (get().busy && (get().busy !== '重建历史' || branch)) return
    if (!ask()) return
    replay(false)
    close()
    const at = { day, seq: idx ?? seqAt(book, day) }
    const arrival = ++seq.current
    if (!history && !past.current) past.current = { target, camera: cam.current, tab }
    await action(branch ? '建立分支' : '重建历史', async () => {
      if (running) await send('PAUSE')
      if (arrival !== seq.current) return
      if (branch) {
        await send('FORK', { at, name: branch })
        past.current = undefined
        replay(false)
        toast('已进入分支 · ' + branch)
      } else {
        await send('SEEK', { at })
        resize(1)
      }
      if (arrival !== seq.current) return
      const next = get().w!
      if (
        (target?.type === 'city' && !next.cities[target.id - 1]) ||
        (target?.type === 'polity' && !next.polities[target.id - 1]) ||
        (target?.type === 'person' && !next.people[target.id - 1])
      )
        selectTarget({ type: 'city', id: 1 }, false)
    })
  }
  function now() {
    replay(false)
    if (get().busy === '重建历史') {
      ++seq.current
      cancel()
    }
    send('RETURN')
      .then(() => {
        if (past.current) {
          select(past.current.target)
          move(past.current.camera)
          change(past.current.tab)
          past.current = undefined
        }
      })
      .catch(report)
  }
  function play(until?: number, extra: Row[] = [], use = speed) {
    if (editor || readOnly) return
    if (history) {
      replay(!playing)
      return
    }
    if (running && until == null) {
      fire('PAUSE')
      return
    }
    close()
    fire('PLAY', {
      speed: use,
      until,
      stops: [...stops, ...extra],
      all: all && !extra.length,
      conserve: options.conserve,
    })
  }
  function step() {
    if (history) {
      if (w.day < head.day) seek(w.day + 1)
    } else fire('STEP')
  }
  function adjust(next: any) {
    rate(next)
    if (running) fire('RATE', { speed: next })
  }
  function latest() {
    return history
      ? '回看中'
      : readOnly
        ? '只读'
        : temporary
          ? '临时世界'
          : saving || (cmp(w, l.head) ? '已存至 ' + l.head.day + ' 日' : '本机已保存')
  }
  const home = () =>
    action('保存并返回', async () => {
      if (temporary && !confirm('本次为临时世界，请先导出重要历史。依然离开？')) return
      await send('CLOSE')
      set({ w: undefined, book: undefined, panel: '', history: false, running: false })
      await list()
    })
  useEffect(() => {
    const persist = () => {
      if (!history)
        remember('view' + book.id, { target, layer, overlays, follow, stops, all, camera: cam.current, skip })
    }
    persist()
    const t = setInterval(persist, 2500)
    return () => {
      clearInterval(t)
      persist()
    }
  }, [target, layer, overlays, follow, stops, all, skip, history])
  useEffect(() => {
    if (!playing) return
    if (!history || w.day >= head.day) {
      replay(false)
      return
    }
    const t = setTimeout(() => {
      send('SEEK', { at: { day: w.day + 1, seq: seqAt(book, w.day + 1) } }).catch((e) => {
        replay(false)
        report(e)
      })
    }, 110)
    return () => clearTimeout(t)
  }, [w.day, playing, history])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        mode ||
        e.defaultPrevented ||
        e.isComposing ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        get().busy ||
        (e.target as Element)?.closest('input,select,textarea,dialog,[contenteditable]')
      )
        return
      if (e.key === 'Escape') {
        if (editor) ask()
        else selectTarget(undefined)
        return
      }
      if (editor) return
      if (e.code === 'Space') {
        if ((e.target as Element).closest('button')) return
        e.preventDefault()
        play()
      }
      if (e.key === '.' && !running && !readOnly) step()
      if (e.key === '[' || e.key === ']')
        adjust(
          speeds[Math.max(0, Math.min(speeds.length - 1, speeds.indexOf(speed) + (e.key === '[' ? -1 : 1)))],
        )
      const p = ({ f: 'search', l: 'layers', h: 'history' } as Row)[e.key.toLowerCase()]
      if (p) open(p)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const pin = (key: string) => {
    if (follow.includes(key)) pins(follow.filter((k) => k !== key))
    else if (follow.length < 5) pins([...follow, key])
    else toast('最多关注 5 个对象')
  }
  const latestEvents = w.events
    .filter((e) => e.type !== 'appointment' && e.type !== 'currency')
    .slice(-2)
    .reverse()
  const first = w.first.state,
    river = w.preset === 'river',
    isStrait = w.preset === 'strait'
  const tutorial = options.tutorial && !skip && !history && !editor && (river || isStrait)
  const undo = journal(book).at(-1)?.before
  const overlayLabels: Row = {
    routes: '商路',
    events: '事件',
    army: '军队',
    rivers: '河流',
    resources: '资源',
    cities: '聚落',
  }
  const previewSample =
    scrub == null
      ? undefined
      : [...w.years, ...w.months]
          .filter((row) => row.day >= l.earliest.day && row.day <= scrub)
          .sort((a, b) => b.day - a.day)[0]
  const controls = (
    <>
      <button onClick={() => open('date')}>到指定日</button>
      <button onClick={() => open('stops')}>暂停条件{stops.length ? ' · ' + stops.length : ''}</button>
      <button onClick={() => open('branches')}>时间线</button>
    </>
  )
  const modal = () => {
    switch (mode) {
      case 'layers':
        return (
          <div className="stack">
            <div className="layerList">
              {worlds.layers.map((k) => (
                <button
                  key={k}
                  className={k === layer ? 'active' : ''}
                  onClick={() => {
                    choose(k)
                    scale('')
                    close()
                  }}
                >
                  {layerNames[k]}
                </button>
              ))}
            </div>
            {layer === 'trade' && (
              <select value={goods} onChange={(e) => filter(e.target.value)}>
                <option value="">全部商品</option>
                {economy.goods.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            )}
            {layer === 'economy' && (
              <select value={measure} onChange={(e) => scale(e.target.value)}>
                <option value="">累计产出</option>
                <option value="perCapita">人均产出</option>
              </select>
            )}
            {layer === 'climate' && (
              <select value={measure} onChange={(e) => scale(e.target.value)}>
                <option value="">气温</option>
                <option value="rain">降水</option>
                <option value="drought">旱情</option>
              </select>
            )}
            <h3>叠加显示 · 最多两项</h3>
            <div className="layerList">
              {Object.entries(overlayLabels).map(([k, n]) => (
                <button
                  key={k}
                  className={overlays.includes(k) ? 'active' : ''}
                  onClick={() =>
                    overlay(
                      overlays.includes(k) ? overlays.filter((t) => t !== k) : [...overlays.slice(-1), k],
                    )
                  }
                >
                  {n}
                </button>
              ))}
            </div>
            <button
              onClick={() => {
                overlay([])
                filter('')
                scale('')
              }}
            >
              清空叠加与筛选
            </button>
          </div>
        )
      case 'date':
      case 'history':
        return <DatePane w={w} book={book} seek={seek} play={(d) => play(d, [], 'max')} mode={mode} />
      case 'branches':
        return <Branches w={w} book={book} seek={seek} />
      case 'load':
        return <Archive book={book} w={w} seek={seek} />
      case 'share':
        return <Share book={book} w={w} layer={layer} />
      case 'stops':
        return (
          <Stops
            w={w}
            city={city}
            stops={stops}
            all={all}
            save={(s, a) => {
              conditions(s)
              and(a)
              close()
              toast('暂停条件已保存')
            }}
          />
        )
      case 'museum':
        return <Museum w={w} book={book} go={go} seek={seek} send={send} follow={follow} />
      case 'test':
        return <Experiments w={w} book={book} send={send} progress={progress} cancel={cancel} close={close} />
      case 'search':
      case 'events':
        return <Search w={w} go={go} events={mode === 'events'} follow={follow} target={target} />
      case 'more':
        return (
          <div className="stack">
            {controls}
            <button
              onClick={() => {
                close()
                step()
              }}
            >
              +1 日
            </button>
            <button onClick={() => panel('history')}>回看历史</button>
          </div>
        )
      case 'menu':
        return (
          <div className="stack">
            <button
              onClick={() => {
                selectTarget({ type: 'world', id: 0 })
                close()
              }}
            >
              世界总览 · {num(w.cities.reduce((n, c) => n + c.n, 0))} 人
            </button>
            <div className="layerList">
              {Object.entries({
                load: '存档与导入',
                share: '分享',
                events: '事件年鉴',
                museum: '历史博物馆',
                branches: '平行世界',
                test: '对照实验',
                history: '历史',
                search: '搜索与关注',
                settings: '设置',
                guide: '游玩指南',
              }).map(([id, n]) => (
                <button key={id} onClick={() => panel(id)}>
                  {n}
                </button>
              ))}
            </div>
            <button onClick={() => intervene()}>干预</button>
            {undo && (
              <button onClick={() => seek(undo.day, undo.seq, '撤回干预 · ' + undo.day)}>
                从上次干预前分支
              </button>
            )}
            <button
              onClick={() => {
                hide(false)
                close()
              }}
            >
              重看场景引导
            </button>
            <button className="primary" onClick={home}>
              <House />
              保存并返回首页
            </button>
            <small>构建 {build}</small>
          </div>
        )
    }
  }
  const dialog = modal()
  return (
    <main className={'game ' + (history ? 'historical' : '')}>
      <header className="gameTop">
        <button className="brand" onClick={() => open('menu')}>
          <img src={mark} />
          万年志
        </button>
        <button className="worldName" onClick={() => open('branches')}>
          <span>{book.title}</span>
          <small>{l.name}</small>
          <ChevronDown />
        </button>
        <nav>
          {['观测', '干预', '历史', '对照实验'].map((v, i) => (
            <button
              key={v}
              className={i === (history ? 2 : editor ? 1 : 0) ? 'current' : ''}
              onClick={() =>
                i === 0
                  ? history
                    ? now()
                    : ask() && close()
                  : i === 1
                    ? intervene()
                    : open(i === 2 ? 'history' : 'test')
              }
            >
              {v}
            </button>
          ))}
        </nav>
        <div className="topRight">
          <button className="status" onClick={() => open('load')}>
            {latest()}
          </button>
          <button className="icon" title="搜索" onClick={() => open('search')}>
            <Magnify />
          </button>
          <button className="desktop" onClick={() => open('load')}>
            <Save />
            存档
          </button>
          <button className="desktop" onClick={() => open('share')}>
            <Share2 />
            分享
          </button>
          <button className="desktop" onClick={() => open('settings')}>
            <Settings2 />
            设置
          </button>
          <button aria-label="菜单" onClick={() => open('menu')}>
            <Menu />
            <span>菜单</span>
          </button>
        </div>
      </header>
      <div className="playfield">
        <section className="mapArea">
          <Atlas
            w={w}
            layer={layer}
            overlays={overlays.filter(
              (k) => !((layer === 'trade' && k === 'routes') || (layer === 'military' && k === 'army')),
            )}
            selected={c?.id || 0}
            focus={focus}
            camera={camera}
            onCamera={(v) => (cam.current = v)}
            follow={follow.filter((k) => k.startsWith('city:')).map((k) => +k.slice(5))}
            onEvent={(id) => go('event', id)}
            onSelect={(id, i) => {
              if (!editor) selectTarget(id ? { type: 'city', id } : { type: 'tile', id: i })
              else if (id) selectTarget({ type: 'city', id })
            }}
            brush={brush.radius}
            brushTool={brush.tool}
            marked={strokes.at(-1)}
            onBrush={(a, erase) =>
              draw((st) => [
                ...st.slice(-16),
                erase
                  ? (st.at(-1) || []).filter((i) => !a.includes(i))
                  : [...new Set([...(st.at(-1) || []), ...a])],
              ])
            }
            goods={goods}
            measure={measure}
            canvasOnly={options.canvas}
            low={options.low}
            reduced={options.reduced}
          />
          <div className="mapTools">
            <button onClick={() => open('layers')}>
              <Layers />
              {layerNames[layer]}
              <ChevronDown />
            </button>
            <button
              aria-label="世界总览"
              onClick={() => {
                if (ask()) selectTarget({ type: 'world', id: 0 })
              }}
            >
              <Globe2 />
            </button>
          </div>
          {history ? (
            <div className="historyBar">
              <span>回看中 · {at(w.day, w.seq)}</span>
              <button onClick={now}>返回现在</button>
              <button className="primary" onClick={() => seek(w.day, w.seq, '第 ' + w.day + ' 日分支')}>
                建立分支
              </button>
            </div>
          ) : (
            tutorial && (
              <div className="lesson">
                <div>
                  <small>
                    {river ? '河湾初火' : '海峡两岸'} · {w.day < 30 ? '第一月' : '观察笔记'}
                  </small>
                  <button aria-label="跳过引导" className="icon" onClick={() => hide(true)}>
                    <X />
                  </button>
                </div>
                {w.day < 30 ? (
                  <button
                    onClick={() => {
                      go('city', 1)
                      change(river ? '经济' : '贸易')
                    }}
                  >
                    {river ? '点亮营地，看看他们的粮仓' : '从岬湾港追踪口粮贸易'} <ArrowRight />
                  </button>
                ) : river ? (
                  !first ? (
                    w.day < 1800 ? (
                      <button
                        onClick={() =>
                          play(
                            1800,
                            [{ kind: 'event', type: 'state', first: true, label: '首个国家成立' }],
                            'max',
                          )
                        }
                      >
                        <FastForward />
                        快进至建国或第 5 年
                      </button>
                    ) : (
                      <button onClick={() => go('polity', 1)}>尚未建国 · 查看缺口</button>
                    )
                  ) : (
                    <>
                      <button onClick={() => go('event', first.id)}>
                        首个国家 · {first.nameAtTime} <ArrowRight />
                      </button>
                      <button onClick={() => seek(Math.max(0, first.day - 360), undefined, '如果河水变少')}>
                        回到一年前并分支
                      </button>
                    </>
                  )
                ) : (
                  <button
                    onClick={() => {
                      go('city', 1)
                      intervene('port')
                    }}
                  >
                    封港一年 · 预览干预 <ArrowRight />
                  </button>
                )}
              </div>
            )
          )}
          {!editor && !history && latestEvents.length > 0 && (
            <div className="ticker">
              {latestEvents.map((e) => (
                <button key={e.id} onClick={() => go('event', e.id)}>
                  <small>第 {e.day} 日</small>
                  <span>{eventName(e)}</span>
                </button>
              ))}
            </div>
          )}
          {follow.length > 0 && (
            <button className="pins" onClick={() => open('search')}>
              <Star />
              {follow.length}
            </button>
          )}
        </section>
        {(editor || target) && (
          <aside className={'side height' + height}>
            <div className="grab">
              <button aria-label="展开或收起" onClick={() => resize((height + 1) % 3)}>
                {height === 2 ? <ChevronDown /> : <ChevronUp />}
              </button>
            </div>
            {editor ? (
              <Edit
                w={w}
                city={city}
                tile={tile}
                op={editor}
                person={target?.type === 'person' ? target.id : undefined}
                brush={brush}
                paint={paint}
                tiles={strokes.at(-1) || []}
                clear={() => draw([])}
                undo={() => draw(strokes.slice(0, -1))}
                close={closeEdit}
              />
            ) : (
              target && (
                <Inspector
                  w={w}
                  target={target}
                  go={go}
                  back={
                    back.length
                      ? () => {
                          selectTarget(back.at(-1), false)
                          stack(back.slice(0, -1))
                        }
                      : undefined
                  }
                  close={() => selectTarget(undefined)}
                  focus={() => locate({ tile, zoom: 6 })}
                  edit={() => intervene()}
                  follow={follow}
                  pin={pin}
                  tab={tab}
                  change={change}
                  seek={seek}
                  archived={archived}
                />
              )
            )}
          </aside>
        )}
      </div>
      <footer className="gameBottom">
        <div className="time">
          <b>{date(book.startYear, w.day || 1)}</b>
          <small title={reason}>
            {w.day === 0 ? '创世 · ' : ''}
            {history ? '回看中' : running ? '推演中' : '已暂停'}　{at(w.day, w.seq)}
            {reason ? ' · ' + reason : ''}
          </small>
        </div>
        <button
          className="play primary"
          aria-label={running || playing ? '暂停' : '播放'}
          disabled={!!editor || (readOnly && !history)}
          onClick={() => play()}
        >
          {running || playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
        </button>
        <button className="step" disabled={running || !!editor || (readOnly && !history)} onClick={step}>
          +1 日
        </button>
        <div className="speed">
          <div>
            {speeds.map((v) => (
              <button key={v} className={speed === v ? 'active' : ''} onClick={() => adjust(v)}>
                {short(v)}
              </button>
            ))}
            <small>日 / 秒　实速 {actual}</small>
          </div>
          <div className="track">
            {scrub != null && (
              <div className="scrub-note">
                <b>预览 · {date(book.startYear, scrub)}</b>
                {previewSample && (
                  <span>
                    第 {previewSample.day} 日记录 · {num(previewSample.pop)} 人 · {previewSample.states} 国
                  </span>
                )}
                <small>松开或按回车重建第 {scrub} 日</small>
              </div>
            )}
            <input
              aria-label="时间轴"
              type="range"
              min={l.earliest.day}
              max={Math.max(head.day, 1)}
              value={scrub ?? w.day}
              onChange={(e) => drag(+e.target.value)}
              onPointerUp={(e) => {
                drag(undefined)
                if (head.day) seek(+e.currentTarget.value)
              }}
              onKeyUp={(e) => {
                if (e.key === 'Escape') drag(undefined)
                if (e.key === 'Enter' && scrub != null) {
                  seek(scrub)
                  drag(undefined)
                }
              }}
            />
            {w.events
              .filter((e) => e.severity >= 2 || e.type === 'command')
              .slice(-50)
              .map((e) => (
                <i
                  key={e.id}
                  style={{
                    left: (100 * (e.day - l.earliest.day)) / Math.max(1, head.day - l.earliest.day) + '%',
                  }}
                />
              ))}
            <small>{scrub == null ? (history ? '历史' : '现在') : '预览'}</small>
          </div>
        </div>
        <div className="timeMore">{controls}</div>
        <select
          className="smallSpeed"
          aria-label="速率"
          value={speed}
          onChange={(e) => adjust(e.target.value === 'max' ? 'max' : +e.target.value)}
        >
          {speeds.map((n) => (
            <option key={n} value={n}>
              {short(n)} {n === 'max' ? '' : '日/秒'}
            </option>
          ))}
        </select>
        <button className="more" aria-label="更多时间控制" onClick={() => open('more')}>
          <Ellipsis />
        </button>
      </footer>
      {dialog && (
        <Dialog key={mode} name={names[mode]} wide={['branches', 'museum', 'test'].includes(mode)}>
          {dialog}
        </Dialog>
      )}
    </main>
  )
}
function App() {
  const { w, book, panel: mode, error, toast: notice, busy, progress } = useSim()
  const [creation, custom] = useState<Config>(),
    [options, update] = useState<Row>({
      ...{ font: 100, reduced: matchMedia('(prefers-reduced-motion:reduce)').matches, tutorial: true },
      ...pref('options', {}),
    })
  useEffect(() => {
    document.documentElement.style.fontSize = (15 * options.font) / 100 + 'px'
    document.body.classList.toggle('large', options.font > 100)
    document.body.classList.toggle('reduced', !!options.reduced)
    remember('options', options)
    let audio: AudioContext | undefined
    const tap = (e: MouseEvent) => {
      if (!options.sound || !(e.target as Element)?.closest('button')) return
      audio ??= new AudioContext()
      const a = audio.createOscillator(),
        g = audio.createGain()
      a.frequency.value = 470
      g.gain.value = 0.025
      g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.06)
      a.connect(g).connect(audio.destination)
      a.start()
      a.stop(audio.currentTime + 0.06)
    }
    document.addEventListener('click', tap)
    return () => {
      document.removeEventListener('click', tap)
      audio?.close()
    }
  }, [options])
  useEffect(() => {
    if (w) custom(undefined)
  }, [!!w])
  useEffect(() => {
    const hide = () => {
      if (document.hidden && get().w) fire('PAUSE', { reason: '页面隐藏，已暂停' })
    }
    document.addEventListener('visibilitychange', hide)
    return () => document.removeEventListener('visibilitychange', hide)
  }, [])
  const dialog =
    mode === 'settings' ? (
      <Settings options={options} edit={update} />
    ) : mode === 'guide' ? (
      <Guide />
    ) : mode === 'theatres' ? (
      <Theatres choose={(id) => start('NEW', { config: config(id) })} />
    ) : mode === 'empty' ? (
      <p>创建一个世界后，这里会收录它的历史。</p>
    ) : mode === 'load' && !w ? (
      <Archive />
    ) : null
  return (
    <>
      {w && book ? (
        <Game key={book.id} w={w} options={options} />
      ) : creation ? (
        <Genesis
          initial={creation}
          back={() => {
            window.history.replaceState(null, '', location.pathname)
            custom(undefined)
          }}
          options={options}
        />
      ) : (
        <Home custom={custom} options={options} />
      )}
      {dialog && (
        <Dialog name={names[mode]} wide={mode === 'theatres'}>
          {dialog}
        </Dialog>
      )}
      {busy && (
        <div className="working" role="status">
          <div className="spinning" />
          {busy}　
          {progress.stage || (progress.total ? '第 ' + progress.done + ' / ' + progress.total + ' 日' : '')}
          {['创世', '重建历史', '对齐历史'].includes(busy) && <button onClick={cancel}>取消</button>}
        </div>
      )}
      {notice && (
        <div role="status" className="toast">
          {notice}
        </div>
      )}
      {error && (
        <Dialog name="未能完成操作" close={() => set({ error: '' })}>
          <p role="alert" className="warn">
            {error}
          </p>
          <button onClick={() => set({ error: '' })}>返回</button>
        </Dialog>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(
  <Boundary>
    <App />
  </Boundary>,
)
