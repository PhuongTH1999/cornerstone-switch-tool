// Cornerstone in a feedback log: which services call it, with which refID and blockID, how long each block takes.
//
// Two request flows:
//   mini app → POST cornerstone-portal-app/v1/app  (one request per block; body has ref_id + blockId)
//   Home     → POST cornerstone-portal-api/v1/home (one request for the whole page; ref_id HomeScreen, no blockId)
// Inside a mini app the Cornerstone SDK also logs (miniapp-cnssdk-logger):
//   package_version_metric | {refId, packageVersion, variant, blockId}   → the block is mounted
//   Platform variant detected ::::: V5
//   View Success|Error Response ::: requestId=… ::: blockId=…           → the block got its response
// The log has no duration field, so time = mount → response, split at the request when there is one.
import { extractPayload, tryJson, type LogEntry, type ParsedLog } from './parse'
import { appLabel } from './analyze'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')

export type CnsFlow = 'app' | 'home'
export type CnsResult = 'success' | 'error' | 'unknown'

export interface CnsCall {
  id: string
  flow: CnsFlow
  /** appId of the mini app, or of the screen that was open (Home, Tab Tôi have no SDK logs). */
  appId: string
  /** "Ví Trả Sau" or "MoMo · Home": names from the log only. */
  service: string
  refId: string
  blockId: string
  packageVersion: string
  variant: string
  requestId: string
  result: CnsResult
  /** First moment we know of: mount, request or response. */
  start: number
  startClock: string
  mountTime?: number
  requestTime?: number
  responseTime?: number
  /** mount → request */
  waitMs?: number
  /** request → response */
  apiMs?: number
  /** mount (or request) → response */
  totalMs?: number
  /** For Home: the screen focus right before the request, and how long after it the request went out. */
  screen?: { name: string, previous: string, clock: string, toRequestMs: number }
  requestEntry?: number
  /** Related lines, in time order. */
  entryIndexes: number[]
  body: unknown
  note: string
}

export interface CnsServiceRow {
  service: string
  appId: string
  flow: CnsFlow
  refId: string
  blockId: string
  packages: string[]
  calls: number
  success: number
  error: number
  unknown: number
  /** total times (ms) of calls that have one */
  timesMs: number[]
}

export interface CnsInsight { level: 'danger' | 'warning' | 'info', title: string, text: string }

export interface CnsReport {
  calls: CnsCall[]
  rows: CnsServiceRow[]
  services: string[]
  refIds: string[]
  blockIds: string[]
  requestCount: number
  homeRequests: number
  appRequests: number
  results: Record<CnsResult, number>
  packages: string[]
  insights: CnsInsight[]
  /** Header fields of the Cornerstone requests that are not secrets (same on every request in practice). */
  headers: Array<{ key: string, value: string, masked: boolean }>
}

const METRIC = /package_version_metric \| (\{.*\})/
const VARIANT = /Platform variant detected :+ *(\w+)/
const RESPONSE = /View (Success|Error) Response ::: requestId=([\w-]+) ::: blockId=([\w.-]+)/

const isCnsRequest = (e: LogEntry) => Boolean(e.http && /cornerstone-portal-(app|api)\//.test(e.http.path))
const flowOf = (e: LogEntry): CnsFlow => (/\/home$/.test(e.http?.path ?? '') ? 'home' : 'app')

interface Metric { e: LogEntry, refId: string, pkg: string, variant: string, blockId: string }

function readMetric(e: LogEntry): Metric | null {
  const json = tryJson(METRIC.exec(e.message)?.[1])
  if (!isObj(json)) return null
  return { e, refId: str(json.refId), pkg: str(json.packageVersion), variant: str(json.variant), blockId: str(json.blockId) }
}

export function analyzeCornerstone(parsed: ParsedLog, appNames: Record<string, string>): CnsReport {
  const { entries } = parsed
  const metrics: Metric[] = []
  const variants: Array<{ e: LogEntry, variant: string }> = []
  const responses: Array<{ e: LogEntry, ok: boolean, requestId: string, blockId: string }> = []
  const requests: LogEntry[] = []
  const screens: Array<{ e: LogEntry, appId: string, name: string, previous: string }> = []

  for (const e of entries) {
    if (e.kind === 'cns') {
      const metric = readMetric(e)
      if (metric) { metrics.push(metric); continue }
      const v = VARIANT.exec(e.message)
      if (v) { variants.push({ e, variant: v[1] }); continue }
      const r = RESPONSE.exec(e.message)
      if (r) responses.push({ e, ok: r[1] === 'Success', requestId: r[2], blockId: r[3] })
    } else if (isCnsRequest(e)) {
      requests.push(e)
    } else if (e.kind === 'screen') {
      const p = extractPayload(e.message)
      if (isObj(p)) screens.push({ e, appId: str(p.app_id), name: str(p.screen_name), previous: str(p.pre_screen_name) })
    }
  }

  const bodyOf = (e: LogEntry): Obj => (isObj(e.http?.body) ? e.http!.body as Obj : {})
  const usedRequests = new Set<number>()
  const calls: CnsCall[] = []
  const lastResponseAt = new Map<string, number>()

  // 1. Blocks with an SDK response: mount → (request) → response
  for (const r of responses) {
    const appId = r.e.appId ?? ''
    const key = `${appId}|${r.blockId}`
    const since = lastResponseAt.get(key) ?? -Infinity
    lastResponseAt.set(key, r.e.time)
    const blockMetrics = metrics.filter(m => m.e.appId === r.e.appId && m.blockId === r.blockId && m.e.time > since && m.e.time <= r.e.time)
    const mount = blockMetrics[0]
    const from = mount?.e.time ?? since
    const request = [...requests].reverse().find(q => !usedRequests.has(q.index) && q.time <= r.e.time && q.time >= from && str(bodyOf(q).blockId) === r.blockId)
    if (request) usedRequests.add(request.index)
    const lastMetric = blockMetrics[blockMetrics.length - 1]
    const startEntry = mount?.e ?? request ?? r.e
    const start = startEntry.time
    const related = new Set<number>([...blockMetrics.map(m => m.e.index), r.e.index])
    if (request) related.add(request.index)
    for (const v of variants) if (v.e.appId === r.e.appId && v.e.time >= start && v.e.time <= r.e.time) related.add(v.e.index)
    const refId = lastMetric?.refId || str(bodyOf(request ?? r.e).ref_id)
    calls.push({
      id: `r${r.e.index}`,
      flow: 'app',
      appId,
      service: appLabel(appNames, appId),
      refId,
      blockId: r.blockId,
      packageVersion: lastMetric?.pkg ?? '',
      variant: blockMetrics.map(m => m.variant).filter(v => v && !v.startsWith('detecting')).pop()
        ?? variants.filter(v => v.e.appId === r.e.appId && v.e.time >= start && v.e.time <= r.e.time).pop()?.variant ?? '',
      requestId: r.requestId,
      result: r.ok ? 'success' : 'error',
      start,
      startClock: startEntry.clock,
      mountTime: mount?.e.time,
      requestTime: request?.time,
      responseTime: r.e.time,
      waitMs: mount && request ? request.time - mount.e.time : undefined,
      apiMs: request ? r.e.time - request.time : undefined,
      totalMs: mount || request ? r.e.time - start : undefined,
      requestEntry: request?.index,
      entryIndexes: [...related].sort((a, b) => a - b),
      body: request?.http?.body ?? null,
      note: request ? '' : 'Có phản hồi nhưng không thấy dòng request /app khớp blockId. Request có thể nằm ở lô log bị thiếu, hoặc block chỉ tải khi cuộn tới.',
    })
  }

  // 2. Requests without an SDK response (Home, Tab Tôi, or a request by refID only)
  for (const q of requests) {
    if (usedRequests.has(q.index)) continue
    const body = bodyOf(q)
    const flow = flowOf(q)
    const refId = str(body.ref_id) || str(body.refId)
    const blockId = str(body.blockId)
    const metric = [...metrics].reverse().find(m => m.refId === refId && m.e.time <= q.time && q.time - m.e.time < 10000)
    const screen = [...screens].reverse().find(s => s.e.time <= q.time)
    const appId = metric?.e.appId ?? screen?.appId ?? ''
    const service = metric ? appLabel(appNames, appId) : `${appLabel(appNames, appId)}${screen?.name ? ' · ' + screen.name : ''}`
    const related = new Set<number>([q.index])
    if (metric) {
      for (const m of metrics) if (m.e.appId === metric.e.appId && m.refId === refId && m.e.time <= q.time && q.time - m.e.time < 10000) related.add(m.e.index)
      for (const v of variants) if (v.e.appId === metric.e.appId && v.e.time <= q.time && q.time - v.e.time < 10000) related.add(v.e.index)
    } else if (screen && q.time - screen.e.time < 30000) {
      related.add(screen.e.index)
    }
    calls.push({
      id: `q${q.index}`,
      flow,
      appId,
      service,
      refId,
      blockId,
      packageVersion: metric?.pkg ?? str(body.version),
      variant: metric?.variant.startsWith('detecting') ? '' : metric?.variant ?? '',
      requestId: '',
      result: 'unknown',
      start: q.time,
      startClock: q.clock,
      requestTime: q.time,
      screen: flow === 'home' && screen ? { name: screen.name, previous: screen.previous, clock: screen.e.clock, toRequestMs: q.time - screen.e.time } : undefined,
      requestEntry: q.index,
      entryIndexes: [...related].sort((a, b) => a - b),
      body: q.http?.body ?? null,
      note: flow === 'home'
        ? 'Luồng Home không ghi phản hồi, nên chỉ đo được từ lúc vào màn hình đến lúc gọi /home.'
        : metric
          ? `Request${blockId ? '' : ' không có blockId'} không có dòng View Response đi kèm.`
          : 'Màn hình này không ghi log SDK, nên không biết package, kết quả và thời gian.',
    })
  }

  calls.sort((a, b) => a.start - b.start)

  // Aggregate per service + refId + blockId
  const rowMap = new Map<string, CnsServiceRow>()
  for (const c of calls) {
    const key = `${c.service}|${c.refId}|${c.blockId}`
    let row = rowMap.get(key)
    if (!row) {
      row = { service: c.service, appId: c.appId, flow: c.flow, refId: c.refId, blockId: c.blockId, packages: [], calls: 0, success: 0, error: 0, unknown: 0, timesMs: [] }
      rowMap.set(key, row)
    }
    row.calls++
    row[c.result]++
    if (c.packageVersion && !row.packages.includes(c.packageVersion)) row.packages.push(c.packageVersion)
    if (c.totalMs !== undefined) row.timesMs.push(c.totalMs)
  }
  const rows = [...rowMap.values()]

  const uniq = (list: string[]) => [...new Set(list.filter(Boolean))]
  const results: Record<CnsResult, number> = { success: 0, error: 0, unknown: 0 }
  for (const c of calls) results[c.result]++

  // Header: only non-secret values are shown in full
  const headers: CnsReport['headers'] = []
  const header = requests.find(q => q.http?.header)?.http?.header
  if (header) {
    for (const [key, value] of Object.entries(header)) {
      if (/^\*+\d*$/.test(key)) continue
      const text = typeof value === 'string' ? value : JSON.stringify(value)
      headers.push({ key, value: text, masked: text === '•••' || text.includes('•••') })
    }
  }

  return {
    calls,
    rows,
    services: uniq(calls.map(c => c.service)),
    refIds: uniq(calls.map(c => c.refId)),
    blockIds: uniq(calls.map(c => c.blockId)),
    requestCount: requests.length,
    homeRequests: requests.filter(q => flowOf(q) === 'home').length,
    appRequests: requests.filter(q => flowOf(q) === 'app').length,
    results,
    packages: uniq(calls.filter(c => c.flow === 'app').map(c => c.packageVersion)),
    insights: buildInsights(calls, metrics, variants, entries, appNames),
    headers,
  }
}

function buildInsights(calls: CnsCall[], metrics: Metric[], variants: Array<{ e: LogEntry, variant: string }>, entries: LogEntry[], appNames: Record<string, string>): CnsInsight[] {
  const out: CnsInsight[] = []
  const s = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1).replace('.', ',')} s` : `${ms} ms`)

  // Blocks that failed
  const byBlock = new Map<string, CnsCall[]>()
  for (const c of calls.filter(c => c.flow === 'app' && c.result !== 'unknown')) byBlock.set(`${c.service}|${c.blockId}`, [...(byBlock.get(`${c.service}|${c.blockId}`) ?? []), c])
  for (const list of byBlock.values()) {
    const errors = list.filter(c => c.result === 'error').length
    if (!errors) continue
    const c = list[0]
    out.push({ level: 'danger', title: `${c.blockId} lỗi ${errors}/${list.length} lần.`, text: `${c.service} dùng package ${c.packageVersion || 'không rõ'}.` })
  }

  // Several package versions in one session
  const packages = [...new Set(calls.filter(c => c.flow === 'app' && c.packageVersion).map(c => `${c.packageVersion}|${c.service}`))]
  const versions = [...new Set(packages.map(p => p.split('|')[0]))]
  if (versions.length > 1) {
    out.push({ level: 'warning', title: `${versions.length} bản package khác nhau trong cùng phiên.`, text: packages.map(p => { const [v, svc] = p.split('|'); return `${svc}: ${v}` }).join(' · ') })
  }

  // Slow blocks
  const slow = calls.filter(c => (c.totalMs ?? 0) >= 3000)
  if (slow.length) {
    out.push({ level: 'warning', title: `${slow.length} block mất hơn 3 giây.`, text: slow.map(c => `${c.blockId} ${s(c.totalMs!)}`).join(' · ') + (slow.some(c => c.requestTime === undefined) ? '. Không thấy request của các block này, có thể block chỉ tải khi cuộn tới.' : '') })
  }

  // Variant detection time
  const detects: string[] = []
  for (const v of variants) {
    const mount = metrics.find(m => m.e.appId === v.e.appId && m.variant.startsWith('detecting') && m.e.time <= v.e.time && v.e.time - m.e.time < 10000)
    if (mount) detects.push(`${appLabel(appNames, v.e.appId ?? '')} ${s(v.e.time - mount.e.time)} (${v.variant})`)
  }
  if (detects.length) out.push({ level: 'info', title: 'Thời gian dò platform variant.', text: detects.join(' · ') })

  // Requests without a logged response
  const unknown = calls.filter(c => c.result === 'unknown')
  if (unknown.length) {
    out.push({ level: 'info', title: `${unknown.length} request không có log phản hồi.`, text: [...new Set(unknown.map(c => c.service))].join(', ') + '. Bật miniapp-cnssdk-logger ở các màn này thì mới đo được.' })
  }

  // The Cornerstone widget bundle reporting 0 ms
  const zero = entries.filter(e => e.kind === 'load' && e.message.includes('[vn.momo.cornerstone]') && /Load time: 0 ms/.test(e.message))
  if (zero.length) out.push({ level: 'info', title: 'Widget vn.momo.cornerstone báo "Load time: 0 ms".', text: `${zero.length} lần. Có thể chỉ số này đang đo sai; xem các dòng BundleLoad quanh ${zero[0].clock}.` })

  return out
}
