import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X, Upload, Download, Copy, Check, ArrowRight, FileDown } from 'lucide-react'
import type { Row, World } from '../sim/state'
import { date, linkData } from '../sim/config'
import {
  useSim,
  panel,
  list,
  action,
  send,
  toast,
  start,
  download,
  line,
  at,
  build,
  layerNames,
  report,
} from '../store'
import type { Book } from '../archive/library'
export function Dialog({
  name,
  children,
  close = () => panel(''),
  wide = false,
}: {
  name: string
  children: ReactNode
  close?: () => void
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      aria-label={name}
      data-wide={wide}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const r = ref.current!.getBoundingClientRect()
          if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close()
        }
      }}
    >
      <header>
        <h2>{name}</h2>
        <button aria-label="关闭" className="icon" onClick={close}>
          <X />
        </button>
      </header>
      <div className="dialogBody">{children}</div>
    </dialog>
  )
}
export function Settings({ options, edit }: { options: Row; edit: (o: Row) => void }) {
  return (
    <div className="stack">
      {Object.entries({
        low: '精简地图细节',
        canvas: '强制二维地图',
        reduced: '减少动态效果',
        conserve: '降低运算占用',
        sound: '按钮提示音',
        tutorial: '显示场景引导',
      }).map(([k, l]) => (
        <label key={k} className="kv">
          {l}
          <input
            type="checkbox"
            checked={!!options[k]}
            onChange={(e) => edit({ ...options, [k]: e.target.checked })}
          />
        </label>
      ))}
      <label className="kv">
        文字大小
        <select value={options.font} onChange={(e) => edit({ ...options, font: +e.target.value })}>
          {[100, 125, 150, 200].map((n) => (
            <option value={n} key={n}>
              {n}%
            </option>
          ))}
        </select>
      </label>
      <h3>键盘操作</h3>
      <p>
        空格播放或暂停，句号单步，方括号换速。方向键移动地图，＋ / − 缩放，Home 查看全图。F 搜索，L 图层，H
        回看，Esc 关闭。
      </p>
      <p className="muted">版本 1.0 · {build.slice(0, 12)}　每年 360 天 · 闭页停表</p>
    </div>
  )
}
export function Guide() {
  return (
    <div className="stack">
      <h3>第一次看文明生长</h3>
      <p>
        从「河湾初火」进入。点青汊营地的口粮储备，按空格，等第一个月结算。点「快进至建国」可以直接找到第一个新国家。
      </p>
      <h3>改变一段历史</h3>
      <p>
        点「历史」回到第 360
        日，建立分支。点「干预」选择「上游少雨」，先预览再确认。另一种走法是打开「对照实验」，在不影响当前世界的副本里探索。
      </p>
      <h3>读懂这个世界</h3>
      <p>
        点左上角切换图层，点地图地块或聚落查看土地、气候、人口和物资。每个月结算生产、交易、消费，每季度迁徙和议事，每年结算出生、死亡和国境。
      </p>
      <p>
        钱以厘入账，1,000 厘为一个记账单位。每人每月需要 1 单位口粮。游戏中的人口、技术与制度均为虚构模型。
      </p>
      <h3>把世界交给朋友</h3>
      <p>
        创世链接只重现起点。想连同干预与历史一起分享，请在「存档」导出
        .civsim。清理浏览器或更换设备前，先下载备份。
      </p>
    </div>
  )
}
export function Archive({
  book,
  w,
  seek,
}: {
  book?: Book
  w?: World
  seek?: (d: number, s: number) => void
}) {
  const [files, volumes] = useState<{ name: string; bytes: ArrayBuffer }[]>([])
  const books = useSim((s) => s.books),
    readOnly = useSim((s) => s.readOnly),
    temporary = useSim((s) => s.temporary),
    past = useSim((s) => s.history)
  const [name, named] = useState(''),
    [scope, choose] = useState('branch'),
    [imported, show] = useState<Row>(),
    [size, estimate] = useState('未知'),
    [durable, setDurable] = useState(''),
    [otherPath, foundOtherPath] = useState(false)
  useEffect(() => {
    list().catch(report)
    send('OTHER_PATHS')
      .then(foundOtherPath)
      .catch(() => {})
    navigator.storage
      ?.estimate()
      .then(({ usage, quota }) => {
        if (quota)
          estimate(
            ((usage || 0) / 1048576).toFixed(1) +
              ' / ' +
              (quota / 1048576).toFixed(0) +
              ' MiB' +
              ((usage || 0) > 0.8 * quota ? ' · 即将用满，请备份' : ''),
          )
      })
      .catch(() => {})
  }, [])
  const l = book ? line(book) : null
  return (
    <div className="stack">
      {book && w && l && (
        <>
          <p className="muted">
            {book.title} / {l.name}　{at(w.day, w.seq)}
            <br />
            {temporary
              ? '临时模式，本次会话结束将丢失'
              : readOnly
                ? '另一标签页正在写入，本页只读'
                : '本机已保存至 ' + at(l.head.day, l.head.seq) + ' · 每 30 秒自动保存'}
          </p>
          {!readOnly && !past && (
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault()
                action('保存世界', async () => {
                  await send('SAVE', { name: name.trim() || '手记 · ' + w.day })
                  named('')
                  toast('存档已写入')
                  await list()
                })
              }}
            >
              <input
                maxLength={40}
                aria-label="存档名称"
                value={name}
                placeholder="给这个时刻命名"
                onChange={(e) => named(e.target.value)}
              />
              <button className="primary">命名保存</button>
            </form>
          )}
          <details>
            <summary>查看恢复点与命名存档</summary>
            {l.points
              .slice()
              .reverse()
              .map((p) => (
                <button className="item" key={p.id} onClick={() => seek?.(p.at.day, p.at.seq)}>
                  <span>
                    {p.name ||
                      ({ auto: '自动保存', genesis: '创世', checkpoint: '十年存档' } as Row)[p.kind] ||
                      '恢复点'}
                  </span>
                  <small>{at(p.at.day, p.at.seq)}</small>
                </button>
              ))}
          </details>
          <h3>导出 .civsim</h3>
          <select aria-label="导出范围" value={scope} onChange={(e) => choose(e.target.value)}>
            <option value="branch">本支完整历史 · 至当前所见</option>
            <option value="tree">整个世界树 · 含所有分支</option>
            <option value="state">仅当前状态 · 不含更早回溯点</option>
          </select>
          <button
            onClick={() =>
              action('整理存档', async () => {
                volumes([])
                const parts: Uint8Array<ArrayBuffer>[] = await send('EXPORT', { scope, volumes: true })
                const base = book.title + '-' + l.name + '-' + w.day
                if (parts.length === 1) download(base + '.civsim', parts[0]!)
                else
                  volumes(
                    parts.map((p, i) => ({
                      name: base + '-' + (i + 1) + 'of' + parts.length + '.civsim',
                      bytes: p.buffer,
                    })),
                  )
              })
            }
          >
            <Download />
            下载存档
          </button>
          {files.length > 0 && (
            <>
              <p>历史较大，请分别下载全部 {files.length} 卷，导入时一起选中。也可以只导出本支。</p>
              {files.map((f) => (
                <button key={f.name} onClick={() => download(f.name, f.bytes)}>
                  {f.name} · {(f.bytes.byteLength / 1048576).toFixed(1)} MiB
                </button>
              ))}
            </>
          )}
          <hr />
        </>
      )}
      <label className="file">
        <Upload />
        从文件导入 .civsim
        <input
          type="file"
          multiple
          accept=".civsim"
          onChange={(e) => {
            const selected = Array.from(e.target.files || [])
            e.target.value = ''
            show(undefined)
            if (selected.length)
              action('校验文件', async () => {
                const size = selected.reduce((v, f) => v + f.size, 0)
                if (selected.some((f) => f.size > 512 * 1048576) || size > 2 ** 31 || selected.length > 512)
                  throw Error('存档超限，每卷最多 512 MiB，整套最多 2 GiB')
                show({
                  ...(await send('IMPORT', {
                    volumes: await Promise.all(selected.map((f) => f.arrayBuffer())),
                  })),
                  size,
                })
              })
          }}
        />
      </label>
      {imported && (
        <div className="notice stack">
          <h3>{imported.title}</h3>
          {imported.recovery && (
            <p>
              {imported.complete ? '已核对当前进度。' : '最近进度未能重建，已退回可验证的快照。'}
              仅恢复当前状态，原世界和历史仍保留。
            </p>
          )}
          <span>
            引擎 {imported.engine} · {(imported.size / 1024).toFixed(1)} KiB
            <br />第 {imported.start.day} 至 {imported.head.day} 日 · {imported.lines} 个分支 ·{' '}
            {imported.rules} 条自动规则
          </span>
          <button className="primary" onClick={() => start('ACCEPT')}>
            另存为新世界 <ArrowRight />
          </button>
          <button onClick={() => show(undefined)}>取消导入</button>
        </div>
      )}
      <h3>此浏览器中的世界</h3>
      {otherPath && (
        <p className="notice">
          在同一站点的其他路径也发现了万年志存储库。如需迁移，请回原网址下载 .civsim 备份，再在这里导入。
        </p>
      )}
      {!books.length && <p className="muted">尚无存档。创建一个世界后，这里会收录它的历史。</p>}
      {books.map((b) => (
        <button key={b.id} className="item" onClick={() => start('OPEN', { id: b.id })}>
          <span>
            {b.title} · {line(b).name}
            <small>{new Date(b.time).toLocaleString('zh-CN')}</small>
          </span>
          <small>{at(line(b).head.day)}</small>
        </button>
      ))}
      {books.length > 0 && (
        <details>
          <summary>检查存档与恢复副本</summary>
          <p>如果存档打不开，可从最近的完整快照和命令重建。原档不会被改写。</p>
          {books.map((b) => (
            <button
              key={b.id}
              className="item"
              onClick={() =>
                action('校验恢复点', async () => {
                  show(undefined)
                  show(await send('RECOVER', { id: b.id }))
                })
              }
            >
              {b.title} · {line(b).name} · {at(line(b).head.day)}　检查
            </button>
          ))}
        </details>
      )}
      <p className="muted">
        仅保存在当前浏览器，清理网站数据前请导出。
        <br />
        此站点使用量 / 总配额　{size}
      </p>
      <button
        onClick={async () => {
          try {
            setDurable(
              (await navigator.storage.persist()) ? '浏览器已允许保留' : '浏览器暂未允许，请下载备份',
            )
          } catch {
            setDurable('当前环境不支持持久化申请')
          }
        }}
      >
        尽量保留本地存档
      </button>
      {durable}
    </div>
  )
}
export function Share({ w, book, layer }: { w: World; book: Book; layer: string }) {
  const root = new URL('.', location.href).href
  const [ok, setOk] = useState('')
  function png() {
    const source = document.querySelector<HTMLCanvasElement>('.atlas-viewport canvas')
    if (!source) return report('地图仍在绘制')
    const c = document.createElement('canvas')
    c.width = source.width
    c.height = source.height + 92
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#102b2e'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.drawImage(source, 0, 0)
    ctx.fillStyle = '#f1c67e'
    ctx.font = '20px SimSun,serif'
    ctx.fillText(
      '万年志 · ' +
        book.title +
        ' / ' +
        line(book).name +
        '　' +
        date(book.startYear, w.day) +
        '　种子 ' +
        w.seed,
      16,
      c.height - 57,
      c.width - 32,
    )
    ctx.font = '16px sans-serif'
    ctx.fillStyle = '#f7efd9'
    ctx.fillText(
      layerNames[layer] +
        '　' +
        [...document.querySelectorAll('.atlas-scale,.atlas-key')].map((el) => el.textContent).join('　'),
      16,
      c.height - 21,
      c.width - 32,
    )
    c.toBlob((b) => {
      if (b) download(book.title + '-' + w.day + '.png', b)
    })
  }
  return (
    <div className="stack">
      {[
        ['游戏网址', root],
        ['创世链接', root + linkData(w.config)],
      ].map(([l, url]) => (
        <div key={l}>
          <h3>{l}</h3>
          <div className="row">
            <input aria-label={l} readOnly value={url} onFocus={(e) => e.target.select()} />
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(url!)
                  setOk(l!)
                } catch {
                  report('请点选链接并手动复制')
                }
              }}
            >
              {ok === l ? <Check /> : <Copy />}复制
            </button>
          </div>
        </div>
      ))}
      <p>每人各玩自己的世界。创世链接仅包含原始剧场、种子和规则，不含你的进度和干预。</p>
      <button onClick={png}>
        <FileDown />
        下载地图 PNG
      </button>
      <button onClick={() => panel('load')}>导出历史与进度</button>
      <button onClick={() => panel('museum')}>导出统计 CSV</button>
    </div>
  )
}
