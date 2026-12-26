import { useEffect, useState } from 'react'
import { ArrowRight, GitBranch, Archive, Clock3, Plus } from 'lucide-react'
import { date, calendar, dayOf, cmp, type Cursor } from '../sim/config'
import type { World, Row } from '../sim/state'
import type { Book, Line } from '../archive/library'
import { send, panel, line, at, report, num, start, action, toast } from '../store'
import Atlas, { type Camera } from '../map/Atlas'
import Chart from './Chart'
import { metrics } from '../sim/metrics'
export function journal(b: Book, l = line(b), limit: Cursor = l.head): Row[] {
  const log = l.log.filter((c) => cmp(c.after, limit) <= 0)
  const parent = b.lines.find((p) => p.id === l.parent)
  return parent ? [...journal(b, parent, cmp(limit, l.forkAt) < 0 ? limit : l.forkAt), ...log] : log
}
export const seqAt = (b: Book, day: number) =>
  journal(b)
    .filter((e) => e.after.day === day)
    .at(-1)?.after.seq ?? (line(b).earliest.day === day ? line(b).earliest.seq : 0)
export type Seek = (day: number, seq?: number, branch?: string) => void
export function DatePane({
  w,
  book,
  seek,
  play,
  mode,
}: {
  w: World
  book: Book
  seek: Seek
  play: (until: number) => void
  mode: string
}) {
  const l = line(book),
    first = l.earliest.day,
    log = journal(book),
    past = mode === 'history'
  const [d, set] = useState(past ? w.day : w.day + 360),
    [s, seq] = useState<number>(),
    [name, rename] = useState(''),
    [span, scale] = useState(l.head.day)
  const start = book.startYear,
    a = calendar(start, d),
    last = seqAt(book, d),
    firstSeq = d === first ? l.earliest.seq : 0,
    choose = (day: number) => {
      set(day)
      seq(undefined)
    }
  const change = (y: number, m: number, date: number) => {
    try {
      choose(dayOf(start, y, m, date))
    } catch (e) {
      report(e)
    }
  }
  const min = Math.max(first, Math.min(l.head.day - span, d - Math.round(span / 2)))
  const valid = d >= first && Number.isSafeInteger(d) && (!past || d <= l.head.day),
    future = valid && d > l.head.day
  return (
    <div className="stack">
      <div className="kv">
        <span>
          {l.name} · {at(w.day, w.seq)}
        </span>
        <b className="gold">{valid ? date(start, d) : '超出可选日期'}</b>
      </div>
      <div className="row wrap">
        <label>
          第{' '}
          <input
            aria-label="目标日"
            type="number"
            min={first}
            max={past ? l.head.day : undefined}
            value={Number.isNaN(d) ? '' : d}
            onChange={(e) => choose(e.target.valueAsNumber)}
          />{' '}
          日
        </label>
        {past ? (
          <>
            <button onClick={() => choose(first)}>创世日</button>
            <button onClick={() => choose(Math.max(first, w.day - 360))}>回到一年前</button>
            <button onClick={() => choose(l.head.day)}>现在</button>
          </>
        ) : (
          [30, 360, 3600, 36000].map((n) => (
            <button key={n} onClick={() => choose(w.day + n)}>
              +{n < 360 ? n + '日' : n / 360 + '年'}
            </button>
          ))
        )}
      </div>
      {!past && (
        <div className="row wrap">
          <select
            aria-label="纪元"
            value={a.year < 0 ? -1 : 1}
            onChange={(e) => change(+e.target.value * Math.abs(a.year), a.month, a.date)}
          >
            <option value="-1">公元前</option>
            <option value="1">公元</option>
          </select>
          <input
            aria-label="年"
            type="number"
            min="1"
            value={Math.abs(a.year) || ''}
            onChange={(e) => {
              if (+e.target.value) change(Math.sign(a.year || 1) * +e.target.value, 12, 30)
            }}
          />
          年
          <input
            aria-label="月"
            type="number"
            min="1"
            max="12"
            value={a.month || ''}
            onChange={(e) => change(a.year, +e.target.value, a.date)}
          />
          月
          <input
            aria-label="日"
            type="number"
            min="1"
            max="30"
            value={a.date || ''}
            onChange={(e) => change(a.year, a.month, +e.target.value)}
          />
          日
        </div>
      )}
      {past && (
        <>
          <input
            aria-label="历史全览"
            type="range"
            min={first}
            max={l.head.day}
            value={d}
            onChange={(e) => choose(+e.target.value)}
          />
          <div className="kv">
            <small>最早第 {first} 日</small>
            <small>第 {l.head.day} 日</small>
          </div>
          {l.head.day > 30 && (
            <>
              <select aria-label="时间尺度" value={span} onChange={(e) => scale(+e.target.value)}>
                {[l.head.day, 36000, 3600, 360, 30]
                  .filter((n, i, a) => n <= l.head.day && a.indexOf(n) === i)
                  .map((n) => (
                    <option key={n} value={n}>
                      放大区间 · {n} 日
                    </option>
                  ))}
              </select>
              {span < l.head.day && (
                <input
                  aria-label="历史局部"
                  type="range"
                  min={min}
                  max={min + span}
                  value={d}
                  onChange={(e) => choose(+e.target.value)}
                />
              )}
            </>
          )}
          {last > 0 && (
            <select aria-label="当日游标" value={s ?? last} onChange={(e) => seq(+e.target.value)}>
              {Array.from({ length: last - firstSeq + 1 }, (_, i) => i + firstSeq).map((i) => (
                <option key={i} value={i}>
                  {i === 0 ? '日末 · 干预前' : '第 ' + i + ' 次修改后'}
                </option>
              ))}
            </select>
          )}
          <p className="muted">回看时不会改动当前进度。在历史上的任意一天建立新分支，就能从那里继续。</p>
        </>
      )}
      <button className="primary" disabled={!valid} onClick={() => (future ? play(d) : seek(d, s ?? last))}>
        <Clock3 />
        {future ? '快进并暂停' : '回看此刻'}
      </button>
      {!future && (
        <div className="row">
          <input
            placeholder="分支名"
            aria-label="分支名"
            maxLength={40}
            value={name}
            onChange={(e) => rename(e.target.value)}
          />
          <button disabled={!valid} onClick={() => seek(d, s ?? last, name.trim() || '第 ' + d + ' 日分支')}>
            <GitBranch />
            由此创建分支
          </button>
        </div>
      )}
      {log.length > 0 && (
        <>
          <h3>干预记录</h3>
          {log
            .slice(-30)
            .reverse()
            .map((c) => (
              <button
                className="item"
                key={at(c.after.day, c.after.seq)}
                onClick={() => {
                  choose(c.before.day)
                  seq(c.before.seq)
                }}
              >
                {at(c.after.day, c.after.seq)}
                <span>回到修改前</span>
              </button>
            ))}
        </>
      )}
      <button onClick={() => panel('branches')}>
        时间线树 <ArrowRight />
      </button>
    </div>
  )
}
export function Branches({ w, book, seek }: { w: World; book: Book; seek: Seek }) {
  const [a, A] = useState(book.active),
    [b, B] = useState(book.lines.find((l) => l.id !== a)?.id || a)
  const lines = book.lines,
    la = lines.find((l) => l.id === a)!,
    lb = lines.find((l) => l.id === b)!
  const min = Math.max(la.earliest.day, lb.earliest.day),
    max = Math.min(la.head.day, lb.head.day)
  const [day, choose] = useState(max),
    [pair, result] = useState<World[]>(),
    [name, rename] = useState(''),
    [cam, sync] = useState<Camera>()
  const [measure, select] = useState(0)
  const selectors = (v: string, fn: (s: string) => void) => (
    <select
      value={v}
      onChange={(e) => {
        fn(e.target.value)
        result(undefined)
      }}
    >
      {lines.map((l) => (
        <option key={l.id} value={l.id}>
          {l.name}
        </option>
      ))}
    </select>
  )
  const both = pair?.map((v) => metrics(v)),
    keys = [
      'pop',
      'stock',
      'consumption',
      'migration',
      'gdp',
      'tech',
      'states',
      'happiness',
      'wars',
      'trade',
    ],
    names = [
      '人口',
      '口粮存量',
      '人均口粮消费',
      '净迁徙',
      '本月产出',
      '已知科技合计',
      '国家数',
      '幸福',
      '战争记录',
      '本月货量',
    ]
  const same = pair && pair[0]!.map.revision === pair[1]!.map.revision
  return (
    <div className="stack">
      {lines.map((l) => (
        <div className="item" key={l.id}>
          <div>
            <strong className={l.id === book.active ? 'gold' : ''}>
              {l.parent ? '↳ ' : ''}
              {l.name}　{l.id === book.active ? '当前' : ''}
            </strong>
            <small>
              {l.parent
                ? '来自 ' +
                  lines.find((p) => p.id === l.parent)?.name +
                  ' / ' +
                  at(l.forkAt.day, l.forkAt.seq)
                : '创世起点'}
              　→　{at(l.head.day, l.head.seq)}
            </small>
          </div>
          {l.id !== book.active && (
            <div className="row">
              <button
                title="归档保留前缀，可恢复"
                onClick={() => {
                  if (confirm((l.archived ? '恢复' : '归档') + '「' + l.name + '」？后代和历史全部保留。'))
                    send('ARCHIVE', { line: l.id, hide: !l.archived }).catch(report)
                }}
              >
                {l.archived ? '恢复' : <Archive />}
              </button>
              {!l.archived && (
                <button onClick={() => start('OPEN', { id: book.id, line: l.id })}>切换</button>
              )}
            </div>
          )}
        </div>
      ))}
      <div className="row">
        <input placeholder="新分支名称" value={name} onChange={(e) => rename(e.target.value)} />
        <button onClick={() => seek(w.day, w.seq, name || '分支 ' + lines.length)}>
          <Plus />
          在此刻分叉
        </button>
      </div>
      {lines.length > 1 && (
        <>
          <h3>同步比较</h3>
          <div className="row wrap">
            A {selectors(a, A)} B {selectors(b, B)}
            <input
              aria-label="对照日期"
              type="number"
              min={min}
              max={max}
              value={day}
              onChange={(e) => choose(+e.target.value)}
            />
            <button
              className="primary"
              disabled={day < min || day > max}
              onClick={() => action('对齐历史', async () => result(await send('PAIR', { a, b, day })))}
            >
              对齐至同一天
            </button>
          </div>
          <p className="muted">
            共同区间为第 {min} 至 {max} 日。{same === false ? '地形版本不同，镜头单独控制。' : ''}
          </p>
          {pair && both && (
            <>
              <div className="twin">
                {pair.map((w, i) => (
                  <section className="mapArea" key={i}>
                    <Atlas
                      w={w}
                      camera={same ? cam : undefined}
                      onCamera={same ? sync : undefined}
                      layer="political"
                      overlays={['cities', 'routes']}
                      compact
                      selected={0}
                      onSelect={() => {}}
                    />
                  </section>
                ))}
              </div>
              <table>
                <thead>
                  <tr>
                    <th>指标</th>
                    <th>A</th>
                    <th>B</th>
                    <th>B − A</th>
                    <th>相对差</th>
                  </tr>
                </thead>
                <tbody>
                  {keys.map((k, i) => {
                    const x = both[0]![k],
                      y = both[1]![k]
                    return (
                      <tr key={k}>
                        <td>
                          <button className="link" onClick={() => select(i)}>
                            {names[i]}
                          </button>
                        </td>
                        <td>{num(x, 3)}</td>
                        <td>{num(y, 3)}</td>
                        <td>{x == null || y == null ? '—' : num(y - x, 3)}</td>
                        <td>{!x || y == null ? '不适用' : num(((y - x) / Math.abs(x)) * 100, 2) + '%'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              <Chart
                series={pair.map((v, i) => ({
                  name: (i ? 'B · ' : 'A · ') + names[measure],
                  points: v.months.map((m) => [m.day, m[keys[measure]!]]),
                }))}
              />
            </>
          )}
        </>
      )}
      <button onClick={() => panel('history')}>选择历史日期</button>
    </div>
  )
}
