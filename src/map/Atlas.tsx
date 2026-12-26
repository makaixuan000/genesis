import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Crosshair, Minus, Plus, RotateCcw } from 'lucide-react'
import type { Application, Sprite, Texture } from 'pixi.js'
import { clip, type World } from '../sim/state'
import { biomes } from '../sim/geo'
import { type Props, type Camera, legend } from './layers'
import { MapPainter, initial, clampCamera, span } from './draw'
import './atlas.css'

export type { Camera, Props as AtlasProps } from './layers'
type Pt = { x: number; y: number }
type Engine = { app: Application; texture: Texture; sprite: Sprite }
type Controls = {
  zoom: (factor: number, x?: number, y?: number) => void
  reset: () => void
  move: (c: Camera, smooth?: boolean, sync?: boolean) => void
  refresh: () => void
}

function describe(w: World, tile: number, id: number) {
  const r = w.regions[w.map.region[tile] - 1],
    c = w.cities[id - 1],
    p = w.polities[(c?.polity || r?.polity || 0) - 1]
  const h = w.map.heightMap[tile]
  const where = (tile % w.map.width) + ' · ' + Math.floor(tile / w.map.width)
  return c
    ? [
        c.name + ' · ' + (p?.name || '无主'),
        c.n.toLocaleString('zh-CN') +
          ' 人 · ' +
          ((c.stock.food || 0) / Math.max(1, c.n * 1000)).toFixed(1) +
          ' 月粮',
      ]
    : r
      ? [
          (p?.name || '中立') + ' · ' + biomes[w.map.biome[tile]] + ' · ' + where,
          h + ' 米 · ' + r.temp.toFixed(1) + ' °C · ' + Math.round(r.rain) + ' 毫米',
        ]
      : ['海洋 · ' + where, '水深 ' + Math.abs(h) + ' 米']
}
function selection(p: Props, anchor: number, tile: number) {
  const { width: W, height: H } = p.w.map,
    out: number[] = []
  if (tile < 0 || anchor < 0) return out
  const radius = clip(Math.round(p.brush || 1), 1, 100) - 1,
    x = tile % W,
    y = Math.floor(tile / W)
  if (p.brushTool === 'rect') {
    const u = anchor % W,
      v = Math.floor(anchor / W),
      dx = span(x - u + W / 2, W) - W / 2
    for (let j = Math.min(y, v); j <= Math.max(y, v); j++)
      for (let i = Math.min(0, dx); i <= Math.max(0, dx); i++) out.push(span(u + i, W) + j * W)
  } else
    for (let j = -radius; j <= radius; j++)
      for (let i = -radius; i <= radius; i++)
        if (i * i + j * j <= radius * radius && y + j >= 0 && y + j < H)
          out.push(span(x + i, W) + (y + j) * W)
  return out
}

export default function Atlas(props: Props) {
  const { preview, compact, w, focus, canvasOnly, low } = props
  const home = preview && !compact
  const div = useRef<HTMLDivElement>(null),
    fallback = useRef<HTMLCanvasElement>(null)
  const controls = useRef<Controls | null>(null),
    state = useRef(props),
    current = useRef<Camera | null>(null)
  const [scale, setScale] = useState({ n: 10, px: 90 })
  const [hover, setHover] = useState<{ x: number; y: number; lines: string[] } | null>(null)
  const [retry, request] = useState(0),
    [lost, setLost] = useState(false)
  const [detail, expand] = useState(false)
  const { label, low: min, high: max, colors } = legend(props)
  useLayoutEffect(() => {
    state.current = props
    controls.current?.refresh()
  }, [props, detail])
  useLayoutEffect(() => {
    const parent = div.current!,
      flat = fallback.current!
    if (!parent || !flat) return
    const painter = new MapPainter()
    let width = 0,
      height = 0,
      dpr = 1,
      frame = 0,
      animation = 0,
      stale = false
    let graphics: Engine | undefined,
      cam: Camera | undefined = current.current || undefined
    let painting = false,
      points = new Set<number>(),
      cursor = -1,
      anchor = -1
    let drag = false,
      hand = false,
      pinch = false,
      hoverTimer = 0,
      longTimer = 0,
      startPt: Pt = { x: 0, y: 0 }
    let timer = 0,
      settle = 0,
      shown = ''
    const active = new Map<number, Pt>()
    function logScale() {
      if (home) return
      const step = painter.rect.step
      const exp = Math.floor(Math.log10(94 / step)),
        unit = 10 ** exp
      const n = Math.max(1, [5, 2, 1].find((v) => v * unit * step <= 94)! * unit)
      const px = Math.round(n * step)
      setScale((a) => (a.n === n && a.px === px ? a : { n, px }))
    }
    function submit() {
      const source = painter.surface
      if (graphics) {
        const { app, texture, sprite } = graphics
        if (app.canvas.width !== source.width || app.canvas.height !== source.height)
          app.renderer.resize(source.width, source.height)
        if (texture.source.width !== source.width || texture.source.height !== source.height) {
          texture.source.resize(source.width, source.height)
          texture.update()
        }
        texture.source.update()
        sprite.scale.set(1, 1)
        app.render()
        return
      }
      if (flat.width !== source.width) flat.width = source.width
      if (flat.height !== source.height) flat.height = source.height
      flat.getContext('2d', { alpha: false })?.drawImage(source, 0, 0)
    }
    function fallbackToCanvas() {
      const old = graphics
      graphics = undefined
      if (old) {
        const target = old.app.canvas
        const dispose = () => {
          try {
            old.app.destroy(true, { children: true, texture: true, textureSource: true })
          } catch {
            /* pending context loss */
          }
        }
        target.remove()
        if (target.getContext('webgl2')?.isContextLost())
          target.addEventListener('webglcontextrestored', dispose, { once: true })
        else dispose()
      }
      flat.hidden = false
      if (!stale) {
        setLost(true)
        submit()
      }
    }
    // Project the already rendered sheet while a gesture is in progress.
    // The full-world relief beneath it keeps newly exposed terrain navigable.
    // On release bake one accurate frame including labels, routes and hit areas.
    function project(view: Camera) {
      const { map: m } = state.current.w,
        from = painter.camera
      const zoom = view.z / from.z,
        step = painter.rect.fit * view.z
      const x = span(from.x - view.x + m.width / 2, m.width) - m.width / 2
      const tx = (width * (1 - zoom)) / 2 + x * step,
        ty = (height * (1 - zoom)) / 2 + (from.y - view.y) * step
      const target = graphics?.app.canvas || flat
      target.style.transformOrigin = '0 0'
      target.style.transform = 'translate3d(' + tx + 'px,' + ty + 'px,0) scale(' + zoom + ')'
      parent.style.backgroundSize = m.width * step + 'px ' + m.height * step + 'px'
      parent.style.backgroundPosition =
        width / 2 - view.x * step + 'px ' + (height / 2 - view.y * step) + 'px'
    }
    function render() {
      frame = 0
      if (!cam || stale || !state.current.w?.map?.width) return
      const p = state.current
      if (
        painter.mark &&
        painter.rect.width === width &&
        painter.rect.height === height &&
        !painting &&
        (animation || settle || (drag && active.size))
      ) {
        project(cam)
        return
      }
      const outer = parent.parentElement?.parentElement,
        b = parent.getBoundingClientRect()
      if (!home)
        painter.blocked = Array.from(
          outer?.querySelectorAll<HTMLElement>(
            '.mapTools,.lesson,.historyBar,.ticker,.pins,.atlas-nav,.atlas-stamp,.previewStamp',
          ) || [],
        )
          .filter((e) => e.offsetWidth > 0)
          .map((el) => {
            const r = el.getBoundingClientRect()
            return { x: r.left - b.left - 3, y: r.top - b.top - 3, w: r.width + 6, h: r.height + 6 }
          })
      painter.paint(p, cam, width, height, dpr, Array.from(points), cursor)
      if (!home && shown !== painter.mark?.overview && painter.mark?.overview) {
        shown = painter.mark.overview
        parent.style.backgroundImage = 'url(' + shown + ')'
        parent.style.backgroundRepeat = 'repeat-x'
      }
      try {
        submit()
      } catch {
        fallbackToCanvas()
      }
      flat.style.transform = ''
      if (graphics) graphics.app.canvas.style.transform = ''
      logScale()
    }
    function refresh() {
      if (!frame && !stale) frame = requestAnimationFrame(render)
    }
    function resize() {
      width = parent.clientWidth
      height = parent.clientHeight
      if (!width || !height) return
      dpr = Math.min(low ? 1 : 2, window.devicePixelRatio || 1)
      const m = state.current.w.map
      if (!m.width) return
      if (!cam || home || compact) cam = initial(state.current, width, height)
      else cam = clampCamera(cam, m, width, height)
      current.current = cam
      if (!compact && !home) state.current.onCamera?.(cam)
      refresh()
    }
    function exchange(target: Camera, sync = true) {
      cam = clampCamera(target, state.current.w.map, width, height)
      current.current = cam
      if (sync) state.current.onCamera?.(cam)
      refresh()
    }
    function move(target: Camera, smooth = false, sync = true) {
      cancelAnimationFrame(animation)
      animation = 0
      if (
        !smooth ||
        state.current.reduced ||
        !cam ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        exchange(target, sync)
        return
      }
      const start = performance.now(),
        from = cam,
        W = state.current.w.map.width
      const dx = span(target.x - from.x + W / 2, W) - W / 2
      const now = (t: number) => {
        const u = clip((t - start) / 260),
          f = 1 - (1 - u) ** 3
        exchange({
          x: from.x + f * dx,
          y: from.y + (target.y - from.y) * f,
          z: from.z + (target.z - from.z) * f,
        })
        animation = u < 1 ? requestAnimationFrame(now) : 0
      }
      animation = requestAnimationFrame(now)
    }
    function zoom(factor: number, x = width / 2, y = height / 2) {
      if (!cam) return
      const rect = painter.rect,
        step = rect.fit * cam.z
      const ratio = cam.z / clip(cam.z * factor, 1, Math.max(20, 35 / rect.fit))
      move({
        x: cam.x + ((x - width / 2) * (1 - ratio)) / step,
        y: cam.y + ((y - height / 2) * (1 - ratio)) / step,
        z: cam.z * factor,
      })
    }
    function reset() {
      const m = state.current.w.map
      move({ x: m.width / 2, y: m.height / 2, z: 1 }, true)
    }
    function local(e: MouseEvent): Pt {
      const b = parent.getBoundingClientRect()
      return { x: e.clientX - b.left, y: e.clientY - b.top }
    }
    function wheel(e: WheelEvent) {
      if (home || e.ctrlKey || e.metaKey) return
      e.preventDefault()
      const pt = local(e)
      clearTimeout(settle)
      settle = window.setTimeout(() => {
        settle = 0
        refresh()
      }, 110)
      zoom(Math.exp(-clip(e.deltaY, -250, 250) * 0.0019), pt.x, pt.y)
    }
    const rect = (pt: Pt) => painter.tile(pt.x, pt.y, state.current.w.map)
    function over(pt: Pt) {
      const hit = painter.hit(pt.x, pt.y, true),
        tile = hit?.tile ?? rect(pt)
      if (tile < 0 || home || compact) return
      setHover({
        x: clip(pt.x + 15, 5, Math.max(6, width - 229)),
        y: clip(pt.y - 78, 6, height - 77),
        lines: describe(state.current.w, tile, hit?.id || 0),
      })
    }
    function hide() {
      clearTimeout(hoverTimer)
      clearTimeout(longTimer)
      setHover(null)
    }
    function stroke(tile: number) {
      if (state.current.brushTool === 'rect') points.clear()
      for (const i of selection(state.current, anchor, tile)) points.add(i)
      refresh()
    }
    function down(e: PointerEvent) {
      if (home) return
      const pt = local(e)
      cancelAnimationFrame(animation)
      animation = 0
      hide()
      if (!active.size && (settle || (graphics?.app.canvas || flat).style.transform)) {
        clearTimeout(settle)
        settle = 0
        cancelAnimationFrame(frame)
        render()
      }
      parent.setPointerCapture(e.pointerId)
      active.set(e.pointerId, pt)
      if (active.size > 1) {
        painting = false
        points.clear()
        drag = true
        pinch = true
        refresh()
        return
      }
      startPt = pt
      drag = false
      pinch = false
      timer = performance.now()
      if (e.pointerType === 'touch')
        longTimer = window.setTimeout(() => {
          drag = true
          over(pt)
        }, 500)
      if (state.current.brush && e.button === 0 && !hand) {
        painting = true
        anchor = rect(pt)
        stroke(anchor)
      } else parent.style.cursor = 'grabbing'
    }
    function distance2() {
      const pair = [...active.values()]
      return Math.hypot(pair[0]!.x - pair[1]!.x, pair[0]!.y - pair[1]!.y)
    }
    function pointer(e: PointerEvent) {
      const pt = local(e),
        prev = active.get(e.pointerId)
      if (!prev) {
        if (state.current.brush) {
          cursor = rect(pt)
          refresh()
          return
        }
        hide()
        hoverTimer = window.setTimeout(() => over(pt), 250)
        parent.style.cursor = painter.hit(pt.x, pt.y) ? 'pointer' : 'grab'
        return
      }
      const before = active.size > 1 ? distance2() : 0
      active.set(e.pointerId, pt)
      if (active.size > 1) {
        const pair = [...active.values()],
          p1 = pair[0]!,
          p2 = pair[1]!
        if (before >= 5) zoom(distance2() / before, (p1.x + p2.x) / 2, (p1.y + p2.y) / 2)
        return
      }
      if (!drag && Math.hypot(pt.x - startPt.x, pt.y - startPt.y) > 5) drag = true
      if (drag) hide()
      if (painting) {
        cursor = rect(pt)
        const count = Math.ceil(Math.hypot(pt.x - prev.x, pt.y - prev.y) / painter.rect.step)
        for (let i = 1; i < count && i < 512; i++)
          stroke(
            rect({ x: prev.x + ((pt.x - prev.x) * i) / count, y: prev.y + ((pt.y - prev.y) * i) / count }),
          )
        stroke(cursor)
        return
      }
      if (drag && cam && !pinch)
        move({
          x: cam.x - (pt.x - prev.x) / painter.rect.step,
          y: cam.y - (pt.y - prev.y) / painter.rect.step,
          z: cam.z,
        })
    }
    function end(e: PointerEvent) {
      const pt = local(e),
        hit = painter.hit(pt.x, pt.y, e.pointerType === 'touch')
      active.delete(e.pointerId)
      clearTimeout(longTimer)
      if (active.size) return
      parent.style.cursor = state.current.brush ? 'crosshair' : 'grab'
      if (e.type === 'pointerup') {
        if (painting && points.size)
          state.current.onBrush?.(
            Array.from(points).sort((a, b) => a - b),
            state.current.brushTool === 'erase',
          )
        else if (!drag && e.button === 0 && !pinch && performance.now() - timer < 1000) {
          if (hit?.event === -1) zoom(1.7, pt.x, pt.y)
          else if (hit?.event && state.current.onEvent) state.current.onEvent(hit.event)
          else if ((hit?.tile ?? rect(pt)) >= 0) state.current.onSelect?.(hit?.id || 0, hit?.tile ?? rect(pt))
        }
      }
      points.clear()
      painting = false
      pinch = false
      refresh()
    }
    function leave() {
      hide()
      cursor = -1
      refresh()
    }
    function dbl(e: MouseEvent) {
      if (!cam || state.current.brush) return
      const pt = local(e),
        q = painter.hit(pt.x, pt.y),
        tile = q?.tile ?? rect(pt),
        W = state.current.w.map.width
      if (tile >= 0) move({ x: (tile % W) + 0.5, y: Math.floor(tile / W) + 0.5, z: cam.z * 1.68 }, true)
    }
    function key(e: KeyboardEvent) {
      if (
        home ||
        compact ||
        !cam ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.isComposing ||
        e.defaultPrevented ||
        document.querySelector('dialog[open],[aria-modal="true"]')
      )
        return
      if ((e.target as HTMLElement)?.closest('input,textarea,button,select,[contenteditable]')) return
      const s = 75 / painter.rect.step
      if (e.key === 'Home') reset()
      else if (e.key === '+' || e.key === '=') zoom(1.4)
      else if (e.key === '-') zoom(1 / 1.4)
      else if (e.key === 'ArrowLeft') move({ ...cam, x: cam.x - s })
      else if (e.key === 'ArrowRight') move({ ...cam, x: cam.x + s })
      else if (e.key === 'ArrowUp') move({ ...cam, y: cam.y - s })
      else if (e.key === 'ArrowDown') move({ ...cam, y: cam.y + s })
      else if (e.key === 'Shift') hand = true
      else return
      e.preventDefault()
    }
    function release(e: KeyboardEvent) {
      if (e.key === 'Shift') hand = false
    }
    function block(e: Event) {
      e.preventDefault()
    }
    controls.current = { move, zoom, reset, refresh }
    const watch = new ResizeObserver(resize)
    watch.observe(parent)
    resize()
    if (!home) {
      parent.addEventListener('wheel', wheel, { passive: false })
      parent.addEventListener('pointerdown', down)
      parent.addEventListener('pointermove', pointer)
      parent.addEventListener('pointerup', end)
      parent.addEventListener('pointercancel', end)
      parent.addEventListener('pointerleave', leave)
      parent.addEventListener('dblclick', dbl)
      parent.addEventListener('contextmenu', block)
      window.addEventListener('keydown', key)
      window.addEventListener('keyup', release)
    }
    flat.hidden = false
    setLost(false)
    const accelerated = async () => {
      if (canvasOnly || home || compact || low || stale || typeof WebGLRenderingContext === 'undefined')
        return
      const target = document.createElement('canvas')
      if (
        !target.getContext('webgl2', {
          alpha: false,
          stencil: true,
          antialias: false,
          preserveDrawingBuffer: true,
        })
      )
        return
      try {
        const { Application, Texture, Sprite } = await import('pixi.js')
        if (stale) return
        const app = new Application()
        await app.init({
          canvas: target,
          width: painter.surface.width,
          height: painter.surface.height,
          preference: 'webgl',
          backgroundAlpha: 1,
          preserveDrawingBuffer: true,
          resolution: 1,
          autoStart: false,
          sharedTicker: false,
        })
        if (stale) {
          app.destroy(true)
          return
        }
        target.setAttribute('aria-hidden', 'true')
        const texture = Texture.from(painter.surface)
        texture.dynamic = true
        const sprite = new Sprite(texture)
        app.stage.addChild(sprite)
        graphics = { app, texture, sprite }
        target.addEventListener(
          'webglcontextlost',
          (e) => {
            e.preventDefault()
            fallbackToCanvas()
          },
          { once: true },
        )
        parent.prepend(target)
        flat.hidden = true
        refresh()
      } catch {
        fallbackToCanvas()
      }
    }
    const launch = window.setTimeout(accelerated, 175)
    return () => {
      stale = true
      watch.disconnect()
      cancelAnimationFrame(frame)
      cancelAnimationFrame(animation)
      clearTimeout(launch)
      clearTimeout(hoverTimer)
      clearTimeout(longTimer)
      clearTimeout(settle)
      parent.style.backgroundImage = ''
      flat.style.transform = ''
      parent.removeEventListener('wheel', wheel)
      parent.removeEventListener('pointerdown', down)
      parent.removeEventListener('pointermove', pointer)
      parent.removeEventListener('pointerup', end)
      parent.removeEventListener('pointercancel', end)
      parent.removeEventListener('pointerleave', leave)
      parent.removeEventListener('dblclick', dbl)
      parent.removeEventListener('contextmenu', block)
      window.removeEventListener('keydown', key)
      window.removeEventListener('keyup', release)
      if (graphics) fallbackToCanvas()
      controls.current = null
    }
  }, [canvasOnly, home, compact, low, retry, w.preset, w.seed, w.map.width])
  useEffect(() => {
    const cam = current.current
    if (focus && cam && focus.tile >= 0 && !home)
      controls.current?.move(
        {
          x: (focus.tile % w.map.width) + 0.5,
          y: Math.floor(focus.tile / w.map.width) + 0.5,
          z: focus.zoom || cam.z,
        },
        true,
      )
  }, [focus])
  useEffect(() => {
    const c = props.camera,
      cur = current.current
    if (c && cur && (cur.x !== c.x || cur.y !== c.y || cur.z !== c.z)) controls.current?.move(c, false, false)
  }, [props.camera])
  return (
    <div
      className={'gen-atlas' + (home ? ' showpiece' : '') + (compact ? ' small-atlas' : '')}
      aria-label={home ? '海峡两岸 · 种子地图' : '世界地图'}
    >
      <div
        className="atlas-viewport"
        ref={div}
        style={{ cursor: home ? 'default' : props.brush ? 'crosshair' : 'grab' }}
        tabIndex={home ? -1 : 0}
        role="img"
        aria-label="地图，方向键移动，加减号缩放，Home 返回全图。也可从搜索定位。"
      >
        <canvas ref={fallback} />
      </div>
      {!home && (
        <>
          <div className="atlas-nav">
            <button
              type="button"
              aria-label="放大地图"
              title="放大 (+)"
              onClick={() => controls.current?.zoom(1.42)}
            >
              <Plus size={18} />
            </button>
            <button
              type="button"
              aria-label="缩小地图"
              title="缩小 (-)"
              onClick={() => controls.current?.zoom(0.704)}
            >
              <Minus size={18} />
            </button>
            <button
              type="button"
              aria-label="全图"
              title="全图 (Home)"
              onClick={() => controls.current?.reset()}
            >
              <Crosshair size={17} />
            </button>
          </div>
          <div className="atlas-stamp">
            <div className="atlas-scale">
              <span style={{ width: scale.px }}>{scale.n} 格</span>
            </div>
            {!compact && (
              <button
                type="button"
                className="atlas-key"
                onClick={() => expand(!detail)}
                aria-label="图例详情"
                aria-expanded={detail}
              >
                <span>{label}</span>
                <span className="atlas-range">
                  <small>{min}</small>
                  <span>
                    {colors.map((t, i) => (
                      <i key={i} style={{ background: t }} />
                    ))}
                  </span>
                  <small>{max}</small>
                </span>
                {detail && (
                  <span className="atlas-detail">
                    第 {w.day} 日 · 固定分级
                    <br />
                    斜线表示占领、混居或数值缺失
                    <br />
                    经济和贸易按最近月末统计
                  </span>
                )}
              </button>
            )}
          </div>
          {lost && (
            <button type="button" className="atlas-restore" onClick={() => request((x) => x + 1)}>
              <RotateCcw size={15} />
              已切换二维 · 重试加速
            </button>
          )}
          {hover && (
            <div className="atlas-tip" style={{ left: hover.x, top: hover.y }}>
              <b>{hover.lines[0]}</b>
              <br />
              {hover.lines[1]}
            </div>
          )}
        </>
      )}
    </div>
  )
}
