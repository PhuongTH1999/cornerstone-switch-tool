/**
 * Tính trục và đường cho biểu đồ đường: vạch chia "đẹp" cho trục giá trị,
 * vạch chia theo mốc giờ cho trục thời gian, và cắt đường ở chỗ mất dữ liệu.
 * Không phụ thuộc React để test được.
 */
import type { MetricPoint } from './grafanaData'

/** Vạch chia trục giá trị theo bước 1, 2, 2.5, 5 × 10^n */
export function niceTicks(min: number, max: number, target = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1]
  if (min === max) { const pad = Math.abs(min) || 1; min -= pad / 2; max += pad / 2 }
  const raw = (max - min) / Math.max(1, target)
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) ?? 10 * mag
  const start = Math.floor(min / step) * step
  const end = Math.ceil(max / step) * step
  const ticks: number[] = []
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Number(v.toPrecision(12)))
  return ticks
}

const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, DAY = 24 * HOUR
const TIME_STEPS = [15 * SEC, 30 * SEC, MIN, 2 * MIN, 5 * MIN, 10 * MIN, 15 * MIN, 30 * MIN, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY]

/** Vạch chia trục thời gian, rơi đúng mốc tròn theo giờ địa phương */
export function timeTicks(from: number, to: number, target = 6): number[] {
  if (!(to > from)) return [from]
  const step = TIME_STEPS.find(s => (to - from) / s <= target) ?? TIME_STEPS[TIME_STEPS.length - 1]
  const offset = new Date(from).getTimezoneOffset() * MIN
  let t = Math.ceil((from - offset) / step) * step + offset
  const ticks: number[] = []
  for (; t <= to; t += step) ticks.push(t)
  return ticks
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** Nhãn vạch thời gian: giờ:phút; thêm giây khi khoảng ngắn; thêm ngày khi dài hơn 1 ngày */
export function formatTick(t: number, span: number): string {
  const d = new Date(t)
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  if (span > 2 * DAY) return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`
  if (span > DAY) return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} ${hm}`
  if (span <= 3 * MIN) return `${hm}:${pad2(d.getSeconds())}`
  return hm
}

/** Thời điểm đầy đủ cho tooltip và bảng */
export function formatTime(t: number): string {
  const d = new Date(t)
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

/** "15 giây", "1 phút", "2 giờ" */
export function formatDuration(ms: number): string {
  if (ms < MIN) return `${Math.round(ms / SEC)} giây`
  if (ms < HOUR) return `${Number((ms / MIN).toFixed(1))} phút`
  if (ms < DAY) return `${Number((ms / HOUR).toFixed(1))} giờ`
  return `${Number((ms / DAY).toFixed(1))} ngày`
}

/** Bước thời gian phổ biến nhất giữa hai điểm liên tiếp (dùng trung vị) */
export function medianStep(points: MetricPoint[]): number {
  const gaps: number[] = []
  for (let i = 1; i < points.length; i++) { const g = points[i].t - points[i - 1].t; if (g > 0) gaps.push(g) }
  if (!gaps.length) return 0
  gaps.sort((a, b) => a - b)
  return gaps[Math.floor(gaps.length / 2)]
}

/**
 * Cắt đường thành các đoạn liền: ngắt ở giá trị rỗng và ở khoảng trống
 * dài hơn `gapFactor` lần bước thường gặp. Không nối qua chỗ mất dữ liệu.
 */
export function segments(points: MetricPoint[], gapFactor = 3): { t: number; v: number }[][] {
  const step = medianStep(points)
  const out: { t: number; v: number }[][] = []
  let current: { t: number; v: number }[] = []
  let prevT: number | null = null
  for (const p of points) {
    const gap = prevT !== null && step > 0 && p.t - prevT > step * gapFactor
    if (p.v === null || gap) { if (current.length) out.push(current); current = [] }
    if (p.v !== null) { current.push({ t: p.t, v: p.v }); prevT = p.t }
    else prevT = null
  }
  if (current.length) out.push(current)
  return out
}

/** Đẩy các nhãn cuối đường ra xa nhau ít nhất `gap` px, giữ trong [min, max] */
export function spreadLabels(ys: number[], gap: number, min: number, max: number): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y)
  for (let k = 1; k < order.length; k++) order[k].y = Math.max(order[k].y, order[k - 1].y + gap)
  const overflow = order.length ? order[order.length - 1].y - max : 0
  if (overflow > 0) for (const o of order) o.y -= overflow
  for (let k = order.length - 2; k >= 0; k--) order[k].y = Math.min(order[k].y, order[k + 1].y - gap)
  for (const o of order) o.y = Math.max(min, o.y)
  const out = new Array<number>(ys.length)
  for (const o of order) out[o.i] = o.y
  return out
}
