/**
 * Đọc dữ liệu Grafana thành một định dạng chung (MetricDataset) cho trang số liệu.
 *
 * Nguồn hỗ trợ:
 * - CSV từ panel: Inspect → Data → Download CSV (có hoặc không "Formatted data", có hoặc không "Series joined by time").
 * - JSON data frame: Inspect → JSON (DataFrame / Panel data), hoặc response của `POST /api/ds/query`
 *   (dạng `{ results: { A: { frames: [...] } } }`). Đây cũng là dạng nguồn API sẽ trả khi có token.
 *
 * Module thuần: không gọi mạng, không lưu gì.
 */

export interface MetricPoint {
  /** epoch ms */
  t: number
  v: number | null
}

export interface CnsKey {
  refId: string
  blockId?: string
  version?: string
}

export interface MetricSeries {
  id: string
  /** Tên gốc từ Grafana */
  name: string
  labels: Record<string, string>
  cns?: CnsKey
  /** Đơn vị sau khi chuẩn hoá: thời lượng luôn là 'ms' */
  unit: string
  points: MetricPoint[]
}

export interface MetricDataset {
  id: string
  title: string
  source: 'csv' | 'json' | 'api'
  /** Thời điểm xuất file, lấy từ tên file Grafana nếu có */
  exportedAt?: string
  series: MetricSeries[]
  warnings: string[]
}

export interface SeriesStats {
  count: number
  latest: number | null
  first: number | null
  avg: number | null
  min: number | null
  max: number | null
  from: number | null
  to: number | null
}

/* ---------------- CSV ---------------- */

/** CSV theo RFC 4180: ngoặc kép, "" bên trong ngoặc, dấu phẩy và xuống dòng trong ô. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const input = text.replace(/^﻿/, '')
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') { cell += '"'; i++ } else quoted = false
      } else cell += ch
      continue
    }
    if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++
      row.push(cell); cell = ''
      if (row.some(c => c !== '')) rows.push(row)
      row = []
    } else cell += ch
  }
  row.push(cell)
  if (row.some(c => c !== '')) rows.push(row)
  return rows
}

/* ---------------- Giá trị và đơn vị ---------------- */

/** Hệ số đổi thời lượng về ms */
const DURATION_TO_MS: Record<string, number> = {
  ns: 1e-6, 'µs': 1e-3, us: 1e-3, ms: 1, s: 1000, sec: 1000, min: 60_000, mins: 60_000, h: 3_600_000, hour: 3_600_000, hours: 3_600_000, day: 86_400_000, days: 86_400_000,
}
/** Hậu tố của định dạng "short" trong Grafana. Không dùng M/B/T đơn lẻ vì dễ nhầm với MB, byte. */
const SHORT_SUFFIX: Record<string, number> = { K: 1e3, Mil: 1e6, Bil: 1e9, Tri: 1e12 }

/** Đơn vị Grafana (config.unit) → đơn vị chuẩn hoá và hệ số */
const GRAFANA_UNITS: Record<string, { unit: string; factor: number }> = {
  ns: { unit: 'ms', factor: 1e-6 }, 'µs': { unit: 'ms', factor: 1e-3 }, us: { unit: 'ms', factor: 1e-3 }, ms: { unit: 'ms', factor: 1 },
  s: { unit: 'ms', factor: 1000 }, m: { unit: 'ms', factor: 60_000 }, h: { unit: 'ms', factor: 3_600_000 }, d: { unit: 'ms', factor: 86_400_000 },
  percent: { unit: '%', factor: 1 }, percentunit: { unit: '%', factor: 100 },
}

const isNullish = (raw: string) => /^(|null|nan|undefined|-|n\/a|no data)$/i.test(raw.trim())

/**
 * Đọc một ô giá trị Grafana: "650 ms", "1.35 s", "12.5%", "3.2 K", "1,350", "42".
 * Thời lượng luôn đổi về ms. Đơn vị lạ giữ nguyên.
 */
export function parseValue(raw: string): { value: number | null; unit: string } {
  const text = raw.trim()
  if (isNullish(text)) return { value: null, unit: '' }
  const match = /^([-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:e[-+]?\d+)?)\s*(.*)$/i.exec(text)
  if (!match) return { value: null, unit: '' }
  const number = Number(match[1].replace(/,/g, ''))
  const suffix = match[2].trim()
  if (suffix === '') return { value: number, unit: '' }
  if (suffix === '%') return { value: number, unit: '%' }
  if (suffix in DURATION_TO_MS) return { value: number * DURATION_TO_MS[suffix], unit: 'ms' }
  if (suffix in SHORT_SUFFIX) return { value: number * SHORT_SUFFIX[suffix], unit: '' }
  return { value: number, unit: suffix }
}

/** Thời gian Grafana: "2026-12-08 18:01:45" (giờ của dashboard, đọc theo giờ máy), ISO, epoch ms hoặc giây. */
export function parseTime(raw: string | number): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? (raw < 1e11 ? raw * 1000 : raw) : null
  const text = raw.trim()
  if (/^\d{10}$/.test(text)) return Number(text) * 1000
  if (/^\d{13}$/.test(text)) return Number(text)
  const local = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(text)
  if (local) {
    const [, y, mo, d, h, mi, s = '0', msPart = '0'] = local
    return new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s), Number(msPart.padEnd(3, '0'))).getTime()
  }
  const parsed = Date.parse(text)
  return Number.isNaN(parsed) ? null : parsed
}

/* ---------------- Tên series ---------------- */

/** Nhãn trong tên series: `app_id: vn.momo.bus, sc: ...` hoặc kiểu Prometheus `{app_id="x", sc="y"}` */
export function parseLabels(name: string): Record<string, string> {
  const labels: Record<string, string> = {}
  const prom = [...name.matchAll(/([A-Za-z_][\w.-]*)="((?:[^"\\]|\\.)*)"/g)]
  if (prom.length) {
    for (const [, k, v] of prom) labels[k] = v
    return labels
  }
  for (const part of name.split(/,\s*(?=[A-Za-z_][\w.-]*:\s)/)) {
    const m = /^([A-Za-z_][\w.-]*):\s(.*)$/.exec(part.trim())
    if (m) labels[m[1]] = m[2].trim()
  }
  return labels
}

/** `ref_<refId>_block_<blockId>_pv_<version>` → refId, blockId, version của package */
export function parseCnsKey(value: string): CnsKey | undefined {
  const full = /^ref_(.+?)_block_(.+)_pv_(.+)$/.exec(value)
  if (full) return { refId: full[1], blockId: full[2], version: full[3] }
  const noBlock = /^ref_(.+?)_pv_(.+)$/.exec(value)
  if (noBlock) return { refId: noBlock[1], version: noBlock[2] }
  const refOnly = /^ref_(.+)$/.exec(value)
  return refOnly ? { refId: refOnly[1] } : undefined
}

function describe(name: string, labels: Record<string, string>): CnsKey | undefined {
  for (const key of ['sc', 'screen', 'ref', 'refId', 'ref_id']) {
    if (labels[key]) {
      const parsed = parseCnsKey(labels[key])
      if (parsed) return parsed
      if (key !== 'sc' && key !== 'screen') return { refId: labels[key] }
    }
  }
  return parseCnsKey(name)
}

/** Tên ngắn để hiển thị: refId · blockId (bỏ tiền tố refId lặp lại) · version */
export function seriesLabel(series: Pick<MetricSeries, 'name' | 'cns'>): string {
  if (!series.cns) return series.name
  const { refId, blockId, version } = series.cns
  const block = blockId?.startsWith(`${refId}_`) ? blockId.slice(refId.length + 1) : blockId
  return [refId, block, version && `v${version}`].filter(Boolean).join(' · ')
}

/* ---------------- Tên file ---------------- */

/** "All RefId P90 Duration E2E Screen-data-2026-12-08 18_32_02.csv" → tiêu đề và thời điểm xuất */
export function titleFromFileName(fileName: string): { title: string; exportedAt?: string } {
  const base = fileName.replace(/\.(csv|json|txt)$/i, '')
  const m = /^(.*?)-data-(\d{4}-\d{2}-\d{2}) (\d{2})_(\d{2})_(\d{2})$/.exec(base)
  if (m) return { title: m[1].trim() || base, exportedAt: `${m[2]} ${m[3]}:${m[4]}:${m[5]}` }
  return { title: base }
}

/* ---------------- Dựng series ---------------- */

let counter = 0
const nextId = (prefix: string) => `${prefix}-${++counter}`

function buildSeries(name: string, points: MetricPoint[], unit: string, extraLabels: Record<string, string> = {}): MetricSeries {
  const labels = { ...parseLabels(name), ...extraLabels }
  const sorted = [...points].sort((a, b) => a.t - b.t)
  return { id: nextId('s'), name, labels, cns: describe(name, labels), unit, points: sorted }
}

/** Đơn vị xuất hiện nhiều nhất trong một cột */
function dominantUnit(units: string[]): string {
  const counts = new Map<string, number>()
  for (const u of units) counts.set(u, (counts.get(u) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
}

export function parseGrafanaCsv(text: string, fileName = 'data.csv'): MetricDataset {
  const { title, exportedAt } = titleFromFileName(fileName)
  const warnings: string[] = []
  const rows = parseCsv(text)
  if (rows.length < 2) throw new Error('File CSV không có dữ liệu (cần dòng tiêu đề và ít nhất một dòng số liệu).')
  const header = rows[0]
  const timeCol = header.findIndex(h => /^(time|thời gian|timestamp)$/i.test(h.trim()))
  if (timeCol < 0) throw new Error('Không thấy cột "Time". File cần xuất từ panel dạng chuỗi thời gian (Inspect → Data → Download CSV).')

  const series: MetricSeries[] = []
  let badTimes = 0
  for (let col = 0; col < header.length; col++) {
    if (col === timeCol) continue
    const cells: { t: number; value: number | null; unit: string }[] = []
    for (const row of rows.slice(1)) {
      const t = parseTime(row[timeCol] ?? '')
      if (t === null) { if (col === (timeCol === 0 ? 1 : 0)) badTimes++; continue }
      cells.push({ t, ...parseValue(row[col] ?? '') })
    }
    const unit = dominantUnit(cells.filter(c => c.value !== null).map(c => c.unit))
    const mixed = cells.some(c => c.value !== null && c.unit !== unit)
    if (mixed) warnings.push(`Cột "${header[col]}" có nhiều đơn vị khác nhau; chỉ giữ giá trị đơn vị ${unit || '(không đơn vị)'}.`)
    const points = cells.map(c => ({ t: c.t, v: c.unit === unit ? c.value : null }))
    if (points.every(p => p.v === null)) { warnings.push(`Cột "${header[col]}" không có giá trị nào, đã bỏ qua.`); continue }
    series.push(buildSeries(header[col].trim() || `Cột ${col + 1}`, points, unit))
  }
  if (badTimes > 0) warnings.push(`${badTimes} dòng có thời gian không đọc được, đã bỏ qua.`)
  if (series.length === 1 && /\ball\b/i.test(title)) {
    warnings.push('File chỉ có 1 series. Muốn lấy mọi series của panel: trong Inspect → Data → Data options, bật "Series joined by time" rồi tải lại.')
  }
  return { id: nextId('d'), title, exportedAt, source: 'csv', series, warnings }
}

/* ---------------- JSON data frame ---------------- */

interface FrameField { name?: string; type?: string; labels?: Record<string, string>; config?: { unit?: string; displayName?: string; displayNameFromDS?: string }; values?: unknown[] }
interface Frame { name?: string; schema?: { name?: string; fields?: FrameField[] }; data?: { values?: unknown[][] }; fields?: FrameField[] }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Tìm mọi data frame trong các dạng JSON Grafana hay gặp */
function collectFrames(value: unknown): Frame[] {
  if (Array.isArray(value)) return value.flatMap(collectFrames)
  if (!isObj(value)) return []
  if (isObj(value.results)) return Object.values(value.results).flatMap(r => (isObj(r) && Array.isArray(r.frames) ? (r.frames as Frame[]) : []))
  if (Array.isArray(value.frames)) return value.frames as Frame[]
  if (Array.isArray(value.series)) return value.series as Frame[]
  if (isObj(value.schema) || Array.isArray(value.fields)) return [value as Frame]
  return []
}

function frameFields(frame: Frame): FrameField[] {
  if (frame.schema?.fields) {
    const values = frame.data?.values ?? []
    return frame.schema.fields.map((f, i) => ({ ...f, values: values[i] ?? [] }))
  }
  return frame.fields ?? []
}

export function parseGrafanaJson(text: string, fileName = 'data.json', source: 'json' | 'api' = 'json'): MetricDataset {
  const { title, exportedAt } = titleFromFileName(fileName)
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch (err) { throw new Error(`JSON không hợp lệ: ${(err as Error).message}`) }
  const frames = collectFrames(parsed)
  if (!frames.length) throw new Error('Không thấy data frame. Hỗ trợ JSON từ Inspect → JSON (DataFrame) hoặc response của /api/ds/query.')
  const warnings: string[] = []
  const series: MetricSeries[] = []
  for (const frame of frames) {
    const fields = frameFields(frame)
    const time = fields.find(f => f.type === 'time') ?? fields.find(f => /^time$/i.test(f.name ?? ''))
    if (!time) { warnings.push(`Frame "${frame.schema?.name ?? frame.name ?? '?'}" không có trường thời gian, đã bỏ qua.`); continue }
    const times = (time.values ?? []).map(v => parseTime(v as string | number))
    for (const field of fields) {
      if (field === time || (field.type && field.type !== 'number')) continue
      const map = GRAFANA_UNITS[field.config?.unit ?? ''] ?? { unit: field.config?.unit ?? '', factor: 1 }
      const points: MetricPoint[] = []
      ;(field.values ?? []).forEach((raw, i) => {
        const t = times[i]
        if (t === null || t === undefined) return
        const v = typeof raw === 'number' && Number.isFinite(raw) ? raw * map.factor : null
        points.push({ t, v })
      })
      const labelText = field.labels && Object.keys(field.labels).length ? Object.entries(field.labels).map(([k, v]) => `${k}: ${v}`).join(', ') : ''
      const name = field.config?.displayNameFromDS || field.config?.displayName || labelText || frame.schema?.name || frame.name || field.name || 'Series'
      series.push(buildSeries(name, points, map.unit, field.labels ?? {}))
    }
  }
  if (!series.length) throw new Error('Không có trường số nào để vẽ.')
  return { id: nextId('d'), title, exportedAt, source, series, warnings }
}

/** Đọc file theo đuôi hoặc nội dung */
export function parseGrafanaFile(text: string, fileName: string): MetricDataset {
  const looksJson = /\.json$/i.test(fileName) || /^\s*[[{]/.test(text)
  return looksJson ? parseGrafanaJson(text, fileName) : parseGrafanaCsv(text, fileName)
}

/* ---------------- Thống kê ---------------- */

export function seriesStats(series: MetricSeries): SeriesStats {
  const values = series.points.filter(p => p.v !== null) as { t: number; v: number }[]
  if (!values.length) return { count: 0, latest: null, first: null, avg: null, min: null, max: null, from: null, to: null }
  let sum = 0, min = Infinity, max = -Infinity
  for (const { v } of values) { sum += v; if (v < min) min = v; if (v > max) max = v }
  return {
    count: values.length, latest: values[values.length - 1].v, first: values[0].v, avg: sum / values.length, min, max,
    from: values[0].t, to: values[values.length - 1].t,
  }
}

/** Hiển thị giá trị: ms ≥ 1000 đổi sang giây */
export function formatValue(value: number | null, unit: string): string {
  if (value === null || !Number.isFinite(value)) return '—'
  if (unit === 'ms') {
    if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(value >= 10_000 ? 1 : 2)} s`
    return `${Math.round(value)} ms`
  }
  const rounded = Math.abs(value) >= 100 ? Math.round(value).toLocaleString('vi-VN') : Number(value.toFixed(2)).toLocaleString('vi-VN')
  return unit === '%' ? `${rounded}%` : unit ? `${rounded} ${unit}` : rounded
}
