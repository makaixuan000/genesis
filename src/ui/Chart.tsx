import { useEffect, useRef, useState } from 'react'
import { num } from '../store'
// Fetch the chart renderer in the background. World creation does not wait for this download.
const renderer = import('./plot').catch(() => null)
export default function Chart({
  series,
  onSeek,
}: {
  series: { name: string; points: [number, number | null][] }[]
  onSeek?: (day: number) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [lib, loaded] = useState<typeof import('./plot') | null>()
  useEffect(() => {
    void renderer.then(loaded)
  }, [])
  useEffect(() => {
    if (!lib) return
    const el = ref.current!,
      c = lib.createChart(el)
    c.setOption({
      animation: false,
      color: ['#f1c67e', '#84d4c1', '#ffad96', '#cfc2fc'],
      textStyle: { color: '#a9c4bf' },
      grid: { left: 16, right: 28, top: 46, bottom: 24, containLabel: true },
      tooltip: { trigger: 'axis', renderMode: 'richText' },
      legend: {
        type: 'scroll',
        top: 4,
        pageTextStyle: { color: '#a9c4bf' },
        textStyle: { color: '#f7efd9' },
      },
      xAxis: {
        type: 'value',
        min: 'dataMin',
        max: 'dataMax',
        axisLabel: { color: '#b3d4cb', hideOverlap: true },
        axisLine: { onZero: false },
        splitLine: { lineStyle: { color: '#ffffff18' } },
      },
      yAxis: {
        type: 'value',
        scale: true,
        axisLabel: { color: '#b3d4cb', hideOverlap: true },
        splitLine: { lineStyle: { color: '#375152' } },
      },
      series: series.map(({ name, points }, i) => ({
        name,
        type: 'line',
        data: points,
        showSymbol: points.length < 60,
        lineStyle: { type: i % 2 ? 'dashed' : 'solid' },
      })),
    })
    c.on('click', (e: any) => {
      if (Array.isArray(e.value)) onSeek?.(e.value[0])
    })
    const obs = new ResizeObserver(() => c.resize())
    obs.observe(el)
    return () => {
      obs.disconnect()
      c.dispose()
    }
  }, [series, onSeek, lib])
  return (
    <>
      {!lib && (
        <p className="muted">
          {lib === null ? '图表加载失败。可以展开下方数据表，联网后刷新重试。' : '正在载入图表…'}
        </p>
      )}
      <div ref={ref} style={{ height: 230, width: '100%', minWidth: 0, display: lib ? 'block' : 'none' }} />
      <details>
        <summary>查看图表数据</summary>
        <div className="chart-data">
          {series.map((s, i) => (
            <div key={i}>
              <h3>{s.name}</h3>
              {s.points.map(([d, n]) => (
                <div className="kv" key={d}>
                  {onSeek ? (
                    <button className="link" onClick={() => onSeek(d)}>
                      第 {d} 日
                    </button>
                  ) : (
                    <span>第 {d} 日</span>
                  )}
                  <span>{num(n, 4)}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </details>
    </>
  )
}
