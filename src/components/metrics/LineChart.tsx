import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { MetricPoint } from '../../lib/metrics/grafanaData'
import { formatValue } from '../../lib/metrics/grafanaData'
import { formatTick, formatTime, niceTicks, segments, spreadLabels, timeTicks } from '../../lib/metrics/chartScale'

export interface ChartSeries {
  id: string
  label: string
  /** Tên ngắn cho nhãn cuối đường; mặc định là label */
  short?: string
  /** Vị trí màu cố định của series (0–7). Màu đi theo series, không theo thứ hạng. */
  slot: number
  points: MetricPoint[]
}

interface Props {
  series: ChartSeries[]
  unit: string
  ariaLabel: string
  height?: number
  /** Nối mọi điểm dù cách xa nhau về thời gian, cho số liệu không đều như các lần chạy benchmark */
  connectGaps?: boolean
}

export const seriesColor = (slot: number) => `var(--series-${slot + 1})`

/** Nhãn trục giá trị: thời gian ≥ 1 giây hiện bằng giây, gọn hơn formatValue */
function axisLabel(v: number, unit: string, max: number): string {
  if (unit === 'ms' && max >= 1000) return `${Number((v / 1000).toFixed(2))} s`
  return formatValue(v, unit)
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

const MARGIN = { top: 14, bottom: 28, left: 64 }

export default function LineChart({ series, unit, ariaLabel, height = 320, connectGaps = false }: Props) {
  const wrap = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  const tip = useRef<HTMLDivElement>(null)
  const [tipW, setTipW] = useState(240)

  const model = useMemo(() => {
    const times = new Set<number>()
    let min = Infinity, max = -Infinity
    const lookup = series.map(s => {
      const m = new Map<number, number>()
      for (const p of s.points) if (p.v !== null) { m.set(p.t, p.v); times.add(p.t); if (p.v < min) min = p.v; if (p.v > max) max = p.v }
      return m
    })
    const sorted = [...times].sort((a, b) => a - b)
    if (!sorted.length) return null
    const yTicks = niceTicks(Math.min(0, min), max, 5)
    return { times: sorted, lookup, from: sorted[0], to: sorted[sorted.length - 1], yTicks, yMin: yTicks[0], yMax: yTicks[yTicks.length - 1], segs: series.map(s => segments(s.points, connectGaps ? Infinity : undefined)) }
  }, [series, connectGaps])

  // Đo bề rộng; gắn lại khi biểu đồ đi từ trạng thái rỗng sang có dữ liệu
  const empty = model === null
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [empty])

  // Đổi dữ liệu thì bỏ vị trí đang trỏ
  useEffect(() => setHover(null), [model])
  // Đo tooltip để đặt nó nằm gọn trong khung
  useLayoutEffect(() => { if (tip.current) setTipW(tip.current.offsetWidth) }, [hover])

  const direct = series.length >= 2 && series.length <= 4 && width >= 560
  const right = direct ? 176 : 16
  const plotW = Math.max(10, width - MARGIN.left - right)
  const plotH = height - MARGIN.top - MARGIN.bottom

  if (!model) return <div className="metrics-chart-empty">Không có điểm dữ liệu nào để vẽ.</div>

  const span = model.to - model.from
  const x = (t: number) => MARGIN.left + (span ? ((t - model.from) / span) * plotW : plotW / 2)
  const y = (v: number) => MARGIN.top + plotH - ((v - model.yMin) / (model.yMax - model.yMin || 1)) * plotH

  const nearest = (px: number) => {
    const t = model.from + ((px - MARGIN.left) / plotW) * span
    let lo = 0, hi = model.times.length - 1
    while (lo < hi) { const mid = (lo + hi) >> 1; if (model.times[mid] < t) lo = mid + 1; else hi = mid }
    if (lo > 0 && t - model.times[lo - 1] < model.times[lo] - t) lo--
    return lo
  }

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    setHover(nearest(e.clientX - box.left))
  }

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const last = model.times.length - 1
    const step = e.shiftKey ? 10 : 1
    if (e.key === 'ArrowLeft') setHover(h => Math.max(0, (h ?? last + 1) - step))
    else if (e.key === 'ArrowRight') setHover(h => Math.min(last, (h ?? -1) + step))
    else if (e.key === 'Home') setHover(0)
    else if (e.key === 'End') setHover(last)
    else if (e.key === 'Escape') setHover(null)
    else return
    e.preventDefault()
  }

  const hoverT = hover !== null ? model.times[hover] : null
  const rows = hoverT === null ? [] : series
    .map((s, i) => ({ s, v: model.lookup[i].get(hoverT) ?? null }))
    .sort((a, b) => (b.v ?? -Infinity) - (a.v ?? -Infinity))
  const hx = hoverT !== null ? x(hoverT) : 0
  // Ưu tiên bên phải đường dọc, rồi bên trái, cuối cùng ép vào trong khung
  const tipLeft = hx + 14 + tipW <= width ? hx + 14 : hx - 14 - tipW >= 0 ? hx - 14 - tipW : Math.max(0, width - tipW)

  // Nhãn cuối đường: đặt ở điểm cuối có giá trị, đẩy ra cho khỏi chồng nhau
  const ends = direct ? series.map((s, i) => {
    const seg = model.segs[i]
    const lastSeg = seg[seg.length - 1]
    const p = lastSeg?.[lastSeg.length - 1]
    return p ? { s, y: y(p.v), v: p.v } : null
  }) : []
  const placed = spreadLabels(ends.map(e => e?.y ?? 0), 16, MARGIN.top + 6, MARGIN.top + plotH)

  const xTicks = timeTicks(model.from, model.to, Math.max(2, Math.floor(plotW / 90)))

  return (
    <div className="metrics-chart">
      {series.length >= 2 && (
        <ul className="metrics-legend" aria-label="Chú thích">
          {series.map(s => (
            <li key={s.id}><span className="metrics-swatch" style={{ background: seriesColor(s.slot) }} aria-hidden="true" />{s.label}</li>
          ))}
        </ul>
      )}
      <div
        ref={wrap}
        className="metrics-plot"
        tabIndex={0}
        role="group"
        aria-label={`${ariaLabel}. Dùng phím mũi tên trái phải để xem từng thời điểm.`}
        onKeyDown={onKey}
        onBlur={() => setHover(null)}
      >
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-hidden="true" onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
            {model.yTicks.map(v => (
              <g key={v}>
                <line className="metrics-grid" x1={MARGIN.left} x2={MARGIN.left + plotW} y1={y(v)} y2={y(v)} />
                <text className="metrics-axis" x={MARGIN.left - 8} y={y(v)} dy="0.32em" textAnchor="end">{axisLabel(v, unit, model.yMax)}</text>
              </g>
            ))}
            {xTicks.map(t => (
              <text key={t} className="metrics-axis" x={x(t)} y={height - 8} textAnchor="middle">{formatTick(t, span)}</text>
            ))}
            {series.map((s, i) => (
              <g key={s.id} stroke={seriesColor(s.slot)} fill={seriesColor(s.slot)}>
                {model.segs[i].map((seg, k) => seg.length === 1
                  ? <circle key={k} cx={x(seg[0].t)} cy={y(seg[0].v)} r={3} stroke="none" />
                  : <path key={k} className="metrics-line" d={seg.map((p, j) => `${j ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('')} />)}
              </g>
            ))}
            {ends.map((e, i) => e && (
              <g key={e.s.id}>
                <line className="metrics-label-leader" x1={MARGIN.left + plotW + 4} x2={MARGIN.left + plotW + 10} y1={e.y} y2={placed[i]} />
                <text className="metrics-direct" x={MARGIN.left + plotW + 14} y={placed[i]} dy="0.32em">{clip(e.s.short ?? e.s.label, 24)}</text>
              </g>
            ))}
            {hoverT !== null && (
              <g>
                <line className="metrics-crosshair" x1={hx} x2={hx} y1={MARGIN.top} y2={MARGIN.top + plotH} />
                {rows.map(({ s, v }) => v !== null && (
                  <circle key={s.id} className="metrics-dot" cx={hx} cy={y(v)} r={4} fill={seriesColor(s.slot)} />
                ))}
              </g>
            )}
          </svg>
        )}
        {hoverT !== null && (
          <div ref={tip} className="metrics-tooltip" style={{ left: tipLeft }} role="status">
            <div className="metrics-tooltip-time">{formatTime(hoverT)}</div>
            {rows.map(({ s, v }) => (
              <div key={s.id} className="metrics-tooltip-row">
                <span className="metrics-swatch" style={{ background: seriesColor(s.slot) }} aria-hidden="true" />
                <span className="metrics-tooltip-name">{s.label}</span>
                <strong>{formatValue(v, unit)}</strong>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
