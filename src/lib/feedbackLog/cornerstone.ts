// Cornerstone in a feedback log: which services call it, with which refID and blockID, how long each call takes.
//
// Two request flows:
//   mini app → POST cornerstone-portal-app/v1/app  (one request per block; body has ref_id + blockId)
//   Home     → POST cornerstone-portal-api/v1/home (one request for the whole page; ref_id HomeScreen, no blockId)
//
// Lines around one call, in order (not every log has all of them):
//   [AppID] miniapp-cnssdk-logger package_version_metric {refId, packageVersion, variant, blockId}  → block mounted (mini app SDK)
//   [Method: CORNERSTONE] cornerstone::init {ref_id, blockId?, version}                              → Cornerstone SDK starts the call
//   [Module: MMS] … sign request: POST https://…/cornerstone-portal-…                                → request leaves the phone
//   [Module: HTTP] [URL: …cornerstone-portal-…] … --exception: none                                  → written when the response is back
//   [Module: MoMoTracker] event: ops_receive_be {api, status, error_code, duration}                  → backend result, as tracked
//   [Method: CORNERSTONE] cornerstone::parsedData {first_loads, lazy_loads}                           → the response, parsed
//   [AppID] miniapp-cnssdk-logger View Success|Error Response ::: requestId ::: blockId              → the block got its data
//   [Method: CORNERSTONE] cornerstone::tracking {events}                                              → impressions sent
// The HTTP line is written after the response (its exception field and the ops_receive_be time match it),
// so it marks "response received", not "request sent". The sign line marks "request sent".
import { extractPayload, parseKvMap, tryJson, type LogEntry, type ParsedLog } from './parse'
import { appLabel } from './analyze'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')
const uniq = (list: string[]) => [...new Set(list.filter(Boolean))]

export type CnsFlow = 'app' | 'home'
export type CnsResult = 'success' | 'error' | 'unknown'

/** Epoch ms of each known moment of a call. */
export interface CnsMarks {
  /** package_version_metric (mini app SDK) */
  mount?: number
  /** cornerstone::init */
  init?: number
  /** MMS sign request: the request leaves */
  sign?: number
  /** HTTP line: the response is back */
  received?: number
  /** cornerstone::parsedData */
  parsed?: number
  /** View Success/Error Response */
  sdk?: number
}

/** prep: start → request sent · network: sent → response back · process: back → parsed/shown · unsplit: start → back when the send time is unknown */
export type CnsSegmentKind = 'prep' | 'network' | 'process' | 'unsplit'
export interface CnsSegment { kind: CnsSegmentKind, offset: number, ms: number }

export interface CnsBackend { status: string, errorCode: string, durationMs?: number, entry: number }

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
  /** First known moment. */
  start: number
  startClock: string
  marks: CnsMarks
  segments: CnsSegment[]
  /** start → last known moment, when there are at least two moments */
  totalMs?: number
  /** For Home: the screen focus right before the call, and how long after it the call started. */
  screen?: { name: string, previous: string, clock: string, toRequestMs: number }
  requestEntry?: number
  /** Related lines, in time order. */
  entryIndexes: number[]
  body: unknown
  /** cornerstone::parsedData payload */
  response?: unknown
  responseEntry?: number
  backend?: CnsBackend
  /** The mini app SDK line View Success/Error Response */
  resultEntry?: number
  /** [CORNERSTONE API] response api lines the Cornerstone widget wrote just after this call */
  widgetResponses: number[]
  /** app_code from the request header, e.g. 5.18.0 */
  appVersion: string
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
  /** Lines the Cornerstone SDK wrote itself ([Method: CORNERSTONE] cornerstone::…), by name. */
  sdkLogs: Record<string, number>
  /** Blocks the mini app SDK mounted together (package_version_metric lines a few ms apart), with what set them off. */
  mounts: CnsMountGroup[]
}

/**
 * request: the block sent its own /app request · response: no request of its own, but the SDK logged a
 * View Response (its data came with another block's request) · none: mounted, no request, no response.
 */
export type CnsMountState = 'request' | 'response' | 'none'

export interface CnsMount {
  refId: string
  blockId: string
  packageVersion: string
  variant: string
  /** The package_version_metric line */
  entry: number
  state: CnsMountState
  callId?: string
}

/** What the user did just before: a tap, a screen change, or opening a mini app. */
export interface CnsTrigger { kind: 'click' | 'screen' | 'open', label: string, entry: number, gapMs: number }

export interface CnsMountGroup {
  id: string
  time: number
  clock: string
  appId: string
  service: string
  mounts: CnsMount[]
  refIds: string[]
  trigger?: CnsTrigger
}

const METRIC = /package_version_metric \| (\{.*\})/
const VARIANT = /Platform variant detected :+ *(\w+)/
const RESPONSE = /View (Success|Error) Response ::: requestId=([\w-]+) ::: blockId=([\w.-]+)/
const SDK_LINE = /^cornerstone::(\w+)/
/** The Cornerstone widget (AppID vn.momo.cornerstone) writes [CORNERSTONE API] response api : {...}, [CORNERSTONE OBSERVER] … */
const WIDGET_LINE = /^\[(CORNERSTONE [A-Z ]+)\]/

/** A line Cornerstone wrote about itself: cornerstone::name, or [CORNERSTONE …] from the widget. Returns its name. */
export function cnsSelfLog(e: LogEntry): string | null {
  const sdk = SDK_LINE.exec(e.message)
  if (sdk) return sdk[1]
  const widget = e.appId === 'vn.momo.cornerstone' ? WIDGET_LINE.exec(e.message) : null
  return widget ? widget[1] : null
}
const SIGN = /sign request: \w+ (https?:\/\/[^\s:]+(?::\d+)?[^\s:]*)/
const CNS_PATH = /cornerstone-portal-(app|api)\//

const pathOf = (url: string) => { try { const u = new URL(url); return u.host + u.pathname } catch { return url.split('?')[0] } }
/** cornerstone-portal-api/v1/home → CORNERSTONE_PORTAL_API_V1_HOME, the name ops_receive_be uses. */
const apiName = (path: string) => path.replace(/^[^/]+\//, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_')
const isCnsRequest = (e: LogEntry) => Boolean(e.http && CNS_PATH.test(e.http.path))
const flowOf = (e: LogEntry): CnsFlow => (/\/home$/.test(e.http?.path ?? '') ? 'home' : 'app')
const WINDOW = 30_000

interface Metric { e: LogEntry, refId: string, pkg: string, variant: string, blockId: string }
interface Stamp { e: LogEntry, payload: Obj }

function readMetric(e: LogEntry): Metric | null {
  const json = tryJson(METRIC.exec(e.message)?.[1])
  if (!isObj(json)) return null
  return { e, refId: str(json.refId), pkg: str(json.packageVersion), variant: str(json.variant), blockId: str(json.blockId) }
}

/** The lines around one HTTP request that belong to it. */
interface Around { sign?: LogEntry, init?: Stamp, parsed?: Stamp, backend?: CnsBackend, backendEntry?: LogEntry, tracking: LogEntry[] }

export function segmentsOf(m: CnsMarks): { segments: CnsSegment[], totalMs?: number, start?: number } {
  const start = m.mount ?? m.init ?? m.sign ?? m.received ?? m.parsed ?? m.sdk
  if (start === undefined) return { segments: [] }
  const end = m.sdk ?? m.parsed ?? m.received
  const segments: CnsSegment[] = []
  const add = (kind: CnsSegmentKind, from?: number, to?: number) => {
    if (from !== undefined && to !== undefined && to > from) segments.push({ kind, offset: from - start, ms: to - from })
  }
  if (m.sign !== undefined) { add('prep', start, m.sign); add('network', m.sign, m.received ?? end) } else add('unsplit', start, m.received ?? end)
  if (m.received !== undefined) add('process', m.received, end)
  const known = Object.values(m).filter(v => v !== undefined).length
  const totalMs = known >= 2 && end !== undefined && end >= start ? end - start : undefined
  return { segments, totalMs, start }
}

export function analyzeCornerstone(parsed: ParsedLog, appNames: Record<string, string>): CnsReport {
  const { entries } = parsed
  const metrics: Metric[] = []
  const variants: Array<{ e: LogEntry, variant: string }> = []
  const responses: Array<{ e: LogEntry, ok: boolean, requestId: string, blockId: string }> = []
  const requests: LogEntry[] = []
  const screens: Array<{ e: LogEntry, appId: string, name: string, previous: string }> = []
  /** start miniapp with props: the mini app the user just opened */
  const opens: Array<{ e: LogEntry, appId: string }> = []
  const inits: Stamp[] = []
  const parsedData: Stamp[] = []
  const sdkTracking: LogEntry[] = []
  const signs: Array<{ e: LogEntry, path: string }> = []
  const receives: Array<{ e: LogEntry, api: string, backend: CnsBackend }> = []
  const sdkLogs: Record<string, number> = {}
  const widgetResponses: LogEntry[] = []

  for (const e of entries) {
    const widget = e.appId === 'vn.momo.cornerstone' ? WIDGET_LINE.exec(e.message) : null
    if (widget) {
      sdkLogs[widget[1]] = (sdkLogs[widget[1]] ?? 0) + 1
      if (widget[1] === 'CORNERSTONE API' && e.message.includes('response api')) widgetResponses.push(e)
      continue
    }
    if (e.kind === 'cns') {
      const sdk = SDK_LINE.exec(e.message)
      if (sdk) {
        sdkLogs[sdk[1]] = (sdkLogs[sdk[1]] ?? 0) + 1
        const payload = extractPayload(e.message)
        const stamp = { e, payload: isObj(payload) ? payload : {} }
        if (sdk[1] === 'init') inits.push(stamp)
        else if (sdk[1] === 'parsedData') parsedData.push(stamp)
        else if (sdk[1] === 'tracking') sdkTracking.push(e)
        continue
      }
      const metric = readMetric(e)
      if (metric) { metrics.push(metric); continue }
      const v = VARIANT.exec(e.message)
      if (v) { variants.push({ e, variant: v[1] }); continue }
      const r = RESPONSE.exec(e.message)
      if (r) responses.push({ e, ok: r[1] === 'Success', requestId: r[2], blockId: r[3] })
    } else if (isCnsRequest(e)) {
      requests.push(e)
    } else if (e.kind === 'open') {
      const appId = /\bappId=(vn\.momo\.[\w.-]+)/.exec(e.message)?.[1]
      if (appId) opens.push({ e, appId })
    } else if (e.kind === 'screen') {
      const p = extractPayload(e.message)
      if (isObj(p)) screens.push({ e, appId: str(p.app_id), name: str(p.screen_name), previous: str(p.pre_screen_name) })
    } else if (e.modules.includes('MMS') && e.message.includes('sign request:')) {
      const url = SIGN.exec(e.message)?.[1]
      if (url && CNS_PATH.test(url)) signs.push({ e, path: pathOf(url) })
    } else if (e.modules.includes('MoMoTracker') && e.message.includes('event: ops_receive_be')) {
      const params = parseKvMap(e.message.slice(e.message.indexOf('{')))
      const api = str(params?.api)
      if (params && api.startsWith('CORNERSTONE')) {
        const duration = Number(params.duration)
        receives.push({ e, api, backend: { status: str(params.status), errorCode: str(params.error_code), durationMs: Number.isFinite(duration) ? Math.round(duration) : undefined, entry: e.index } })
      }
    }
  }

  // Lines that belong to each HTTP request
  const used = new Set<number>()
  const around = new Map<number, Around>()
  requests.forEach((q, n) => {
    const body = isObj(q.http?.body) ? q.http!.body as Obj : {}
    const nextRequest = requests[n + 1]
    const sign = [...signs].reverse().find(s => !used.has(s.e.index) && s.path === q.http!.path && s.e.index < q.index && q.time - s.e.time <= WINDOW)
    if (sign) used.add(sign.e.index)
    const before = (sign?.e ?? q)
    const init = [...inits].reverse().find(i => !used.has(i.e.index) && i.e.index < before.index && before.time - i.e.time <= WINDOW
      && str(i.payload.ref_id) === str(body.ref_id) && str(i.payload.blockId) === str(body.blockId))
    if (init) used.add(init.e.index)
    const parsedLine = parsedData.find(p => !used.has(p.e.index) && p.e.index > q.index && (!nextRequest || p.e.index < nextRequest.index) && p.e.time - q.time <= 5000)
    if (parsedLine) used.add(parsedLine.e.index)
    const receive = receives.find(r => !used.has(r.e.index) && r.api === apiName(q.http!.path) && r.e.time >= q.time && r.e.time - q.time <= 1000)
    if (receive) used.add(receive.e.index)
    const until = nextRequest ? Math.min(nextRequest.time, q.time + 10_000) : q.time + 10_000
    const tracking = sdkTracking.filter(t => !used.has(t.index) && t.time >= q.time && t.time <= until)
    for (const t of tracking) used.add(t.index)
    around.set(q.index, { sign: sign?.e, init, parsed: parsedLine, backend: receive?.backend, backendEntry: receive?.e, tracking })
  })

  const bodyOf = (e: LogEntry): Obj => (isObj(e.http?.body) ? e.http!.body as Obj : {})
  const usedRequests = new Set<number>()
  const calls: CnsCall[] = []
  const lastResponseAt = new Map<string, number>()

  const resultOf = (q: LogEntry | undefined, a: Around | undefined, sdkOk?: boolean): CnsResult => {
    if (sdkOk !== undefined) return sdkOk ? 'success' : 'error'
    if (a?.backend) return a.backend.status === 'success' && (a.backend.errorCode === '' || a.backend.errorCode === '0') ? 'success' : 'error'
    const exception = q?.http?.exception.toLowerCase()
    if (exception && exception !== 'none' && exception !== 'null') return 'error'
    return a?.parsed ? 'success' : 'unknown'
  }
  const relatedOf = (q: LogEntry | undefined, a: Around | undefined) => {
    const out: number[] = []
    if (q) out.push(q.index)
    if (a) for (const e of [a.sign, a.init?.e, a.parsed?.e, a.backendEntry, ...a.tracking]) if (e) out.push(e.index)
    return out
  }

  // 1. Blocks with a mini app SDK response: mount → (request) → response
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
    const a = request ? around.get(request.index) : undefined
    const lastMetric = blockMetrics[blockMetrics.length - 1]
    const marks: CnsMarks = { mount: mount?.e.time, init: a?.init?.e.time, sign: a?.sign?.time, received: request?.time, parsed: a?.parsed?.e.time, sdk: r.e.time }
    const { segments, totalMs, start = r.e.time } = segmentsOf(marks)
    const startEntry = [mount?.e, a?.init?.e, a?.sign, request, r.e].find(e => e && e.time === start) ?? r.e
    const related = new Set<number>([...blockMetrics.map(m => m.e.index), r.e.index, ...relatedOf(request, a)])
    for (const v of variants) if (v.e.appId === r.e.appId && v.e.time >= start && v.e.time <= r.e.time) related.add(v.e.index)
    calls.push({
      id: `r${r.e.index}`,
      flow: 'app',
      appId,
      service: appLabel(appNames, appId),
      refId: lastMetric?.refId || str(bodyOf(request ?? r.e).ref_id),
      blockId: r.blockId,
      packageVersion: lastMetric?.pkg ?? '',
      variant: blockMetrics.map(m => m.variant).filter(v => v && !v.startsWith('detecting')).pop()
        ?? variants.filter(v => v.e.appId === r.e.appId && v.e.time >= start && v.e.time <= r.e.time).pop()?.variant ?? '',
      requestId: r.requestId,
      result: resultOf(request, a, r.ok),
      start,
      startClock: startEntry.clock,
      marks,
      segments,
      totalMs,
      requestEntry: request?.index,
      entryIndexes: [...related].sort((x, y) => x - y),
      body: request?.http?.body ?? null,
      response: a?.parsed?.payload,
      responseEntry: a?.parsed?.e.index,
      backend: a?.backend,
      resultEntry: r.e.index,
      widgetResponses: [],
      appVersion: str(request?.http?.header?.app_code),
      note: request ? '' : 'Có phản hồi nhưng không thấy dòng request /app khớp blockId. Request có thể nằm ở lô log bị thiếu, hoặc block chỉ tải khi cuộn tới.',
    })
  }

  // 2. Requests without a mini app SDK response (Home, Tab Tôi, or a request by refID only)
  for (const q of requests) {
    if (usedRequests.has(q.index)) continue
    const a = around.get(q.index)
    const body = bodyOf(q)
    const flow = flowOf(q)
    const refId = str(body.ref_id) || str(body.refId)
    const blockId = str(body.blockId)
    const metric = [...metrics].reverse().find(m => m.refId === refId && m.e.time <= q.time && q.time - m.e.time < 10000)
    const marks: CnsMarks = { mount: metric?.e.time, init: a?.init?.e.time, sign: a?.sign?.time, received: q.time, parsed: a?.parsed?.e.time }
    const { segments, totalMs, start = q.time } = segmentsOf(marks)
    const startEntry = [metric?.e, a?.init?.e, a?.sign, q].find(e => e && e.time === start) ?? q
    const screen = [...screens].reverse().find(s => s.e.time <= start)
    // A mini app opened after the last screen focus owns its /app requests (Lịch sử and Tôi tabs log no focus)
    const opened = flow === 'app' && !metric ? [...opens].reverse().find(o => o.e.time <= start && (!screen || o.e.time > screen.e.time)) : undefined
    const appId = metric?.e.appId ?? opened?.appId ?? screen?.appId ?? ''
    const service = metric || opened ? appLabel(appNames, appId) : `${appLabel(appNames, appId)}${screen?.name ? ' · ' + screen.name : ''}`
    const related = new Set<number>(relatedOf(q, a))
    if (metric) {
      for (const m of metrics) if (m.e.appId === metric.e.appId && m.refId === refId && m.e.time <= q.time && q.time - m.e.time < 10000) related.add(m.e.index)
      for (const v of variants) if (v.e.appId === metric.e.appId && v.e.time <= q.time && q.time - v.e.time < 10000) related.add(v.e.index)
    } else if (screen && start - screen.e.time < 30000) {
      related.add(screen.e.index)
    }
    const result = resultOf(q, a)
    calls.push({
      id: `q${q.index}`,
      flow,
      appId,
      service,
      refId,
      blockId,
      packageVersion: metric?.pkg || str(a?.init?.payload.version) || str(body.version),
      variant: metric?.variant.startsWith('detecting') ? '' : metric?.variant ?? '',
      requestId: '',
      result,
      start,
      startClock: startEntry.clock,
      marks,
      segments,
      totalMs,
      screen: flow === 'home' && screen ? { name: screen.name, previous: screen.previous, clock: screen.e.clock, toRequestMs: start - screen.e.time } : undefined,
      requestEntry: q.index,
      entryIndexes: [...related].sort((x, y) => x - y),
      body: q.http?.body ?? null,
      response: a?.parsed?.payload,
      responseEntry: a?.parsed?.e.index,
      backend: a?.backend,
      widgetResponses: [],
      appVersion: str(q.http?.header?.app_code),
      note: a?.parsed ? ''
        : flow === 'home'
          ? 'Không có dòng cornerstone::parsedData sau request này, nên không xem được response. Thời gian chỉ đo tới lúc dòng HTTP được ghi.'
          : metric
            ? `Request${blockId ? '' : ' không có blockId'} không có dòng View Response hay cornerstone::parsedData đi kèm.`
            : 'Màn hình này không ghi log SDK, nên không biết package, kết quả và thời gian.',
    })
  }

  calls.sort((x, y) => x.start - y.start)

  // Widget API responses: give each to the call that ended last, up to 3 s before it
  for (const w of widgetResponses) {
    let best: CnsCall | undefined
    for (const c of calls) {
      const end = c.marks.sdk ?? c.marks.parsed ?? c.marks.received
      if (end !== undefined && end <= w.time && w.time - end <= 3000 && (!best || end > (best.marks.sdk ?? best.marks.parsed ?? best.marks.received)!)) best = c
    }
    if (best) {
      best.widgetResponses.push(w.index)
      best.entryIndexes = [...best.entryIndexes, w.index].sort((x, y) => x - y)
    }
  }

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

  const mounts = buildMounts(metrics, calls, entries, appNames)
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
    packages: uniq(calls.map(c => c.packageVersion)),
    insights: buildInsights(calls, metrics, variants, entries, appNames, mounts),
    headers,
    sdkLogs,
    mounts,
  }
}

/** Calls of the same app, at most this far apart with no screen change between them, count as one screen load. */
export const SAME_SCREEN_MS = 5000
/** Native and JS lines are flushed apart: a screen change logged up to this long after a call may have happened before it. */
const NAV_SLACK_MS = 1000

const NAVIGATED = /event: (?:auto|service)_screen_navigated\b/

/** A line that says the user moved to another screen: screen focus, a mini app opening, or a *_screen_navigated event. */
export function isNavigation(e: LogEntry): boolean {
  return e.kind === 'screen' || e.kind === 'open' || (e.modules.includes('MoMoTracker') && NAVIGATED.test(e.message))
}

const CLICKED = /event: (?:auto_component|service_button|service_component|roothome_component|auto_button|service_icon)_clicked\b/

/** A tap the tracker logged: MoMoTracker *_clicked. */
export function isClick(e: LogEntry): boolean {
  return e.modules.includes('MoMoTracker') && CLICKED.test(e.message)
}

const GENERIC = /^(TouchableOpacity|Touchable\w*|Pressable|Button|View|Screen|null|undefined)?$/
/** button_name, then icon_name, the home service, component_name: the first one that says something. */
export function clickLabel(e: LogEntry): string {
  const p = parseKvMap(e.message.slice(e.message.indexOf('{')))
  if (!p) return ''
  for (const k of ['button_name', 'icon_name', 'service', 'component_name']) {
    const v = str(p[k])
    if (!GENERIC.test(v)) return v
  }
  return ''
}

/** package_version_metric lines this close together (same app) are one mount. */
const MOUNT_GAP_MS = 150
/** A tap this long before a mount set it off; a screen change this long before. */
const CLICK_WINDOW_MS = 1500
const NAV_WINDOW_MS = 3000

function buildMounts(metrics: Metric[], calls: CnsCall[], entries: LogEntry[], appNames: Record<string, string>): CnsMountGroup[] {
  const clicks = entries.filter(isClick)
  const navs = entries.filter(isNavigation)
  const sorted = metrics.filter(m => m.blockId).sort((a, b) => a.e.time - b.e.time)
  const raw: Metric[][] = []
  for (const m of sorted) {
    const g = [...raw].reverse().find(x => x[0].e.appId === m.e.appId)
    if (g && m.e.time - g[g.length - 1].e.time <= MOUNT_GAP_MS) g.push(m)
    else raw.push([m])
  }
  return raw.map(list => {
    const first = list[0]
    const appId = first.e.appId ?? ''
    const byBlock = new Map<string, Metric[]>()
    for (const m of list) byBlock.set(m.blockId, [...(byBlock.get(m.blockId) ?? []), m])
    const mounts: CnsMount[] = [...byBlock.values()].map(ms => {
      const m = ms[0]
      const candidates = calls.filter(c => c.entryIndexes.includes(m.e.index)
        || (c.blockId === m.blockId && c.start >= m.e.time - 50 && c.start - m.e.time < 10000))
      const call = candidates.find(c => c.requestEntry !== undefined) ?? candidates[0]
      const state: CnsMountState = call?.requestEntry !== undefined ? 'request' : call && call.result !== 'unknown' ? 'response' : 'none'
      return {
        refId: m.refId,
        blockId: m.blockId,
        packageVersion: m.pkg,
        variant: ms.map(x => x.variant).filter(v => v && !v.startsWith('detecting')).pop() ?? '',
        entry: m.e.index,
        state,
        callId: call?.id,
      }
    })
    // What set it off: the last tap just before (the most telling of a burst of tap events), else the last screen change
    const start = first.e.time
    const near = clicks.filter(c => c.time <= start && start - c.time <= CLICK_WINDOW_MS)
    let trigger: CnsTrigger | undefined
    if (near.length) {
      const last = near[near.length - 1]
      const burst = near.filter(c => last.time - c.time <= 150)
      const best = [...burst].reverse().find(c => clickLabel(c)) ?? last
      trigger = { kind: 'click', label: clickLabel(best) || 'một nút', entry: best.index, gapMs: start - best.time }
    } else {
      const nav = [...navs].reverse().find(n => n.time <= start && start - n.time <= NAV_WINDOW_MS)
      if (nav) {
        const p = extractPayload(nav.message.includes('params:') ? nav.message.slice(nav.message.indexOf('{')) : nav.message)
        const label = isObj(p) ? str(p.screen_name) || str(p.code) || str(p.appId) : ''
        trigger = { kind: nav.kind === 'open' ? 'open' : 'screen', label: label || 'màn hình mới', entry: nav.index, gapMs: start - nav.time }
      }
    }
    return {
      id: `m${first.e.index}`,
      time: start,
      clock: first.e.clock,
      appId,
      service: appLabel(appNames, appId),
      mounts,
      refIds: uniq(mounts.map(m => m.refId)),
      trigger,
    }
  })
}

export interface MixedRefIds { screen: string, refIds: string[], calls: CnsCall[] }

/**
 * One screen that asked Cornerstone for more than one ref_id in one load.
 * Calls of the same app chain into one load while they are at most
 * SAME_SCREEN_MS apart and no screen change sits between them. An empty
 * ref_id means the log lost it, so it does not count as a different one.
 */
export function mixedRefIds(calls: CnsCall[], navTimes: number[]): MixedRefIds[] {
  const navBetween = (from: number, to: number) => navTimes.some(t => t > from && t <= to + NAV_SLACK_MS)
  const loads = new Map<string, CnsCall[][]>()
  for (const c of [...calls].filter(c => c.appId && c.refId).sort((a, b) => a.start - b.start)) {
    const list = loads.get(c.appId) ?? []
    const last = list[list.length - 1]
    const prev = last?.[last.length - 1]
    if (prev && c.start - prev.start <= SAME_SCREEN_MS && !navBetween(prev.start, c.start)) last.push(c)
    else list.push([c])
    loads.set(c.appId, list)
  }
  const out: MixedRefIds[] = []
  for (const list of loads.values()) for (const load of list) {
    const refIds = [...new Set(load.map(c => c.refId))]
    if (refIds.length > 1) out.push({ screen: load[0].service, refIds, calls: load })
  }
  return out.sort((a, b) => a.calls[0].start - b.calls[0].start)
}

function buildInsights(calls: CnsCall[], metrics: Metric[], variants: Array<{ e: LogEntry, variant: string }>, entries: LogEntry[], appNames: Record<string, string>, mounts: CnsMountGroup[] = []): CnsInsight[] {
  const out: CnsInsight[] = []
  const s = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1).replace('.', ',')} s` : `${ms} ms`)

  // One tap mounting blocks of several refIDs at once
  const multi = mounts.filter(g => g.refIds.length > 1 && g.trigger?.kind === 'click')
  if (multi.length) {
    out.push({
      level: 'warning',
      title: `${multi.length} lần bấm gắn block thuộc ${Math.max(...multi.map(g => g.refIds.length))} refID cùng lúc.`,
      text: multi.slice(0, 6).map(g => {
        const sent = g.mounts.filter(m => m.state === 'request').map(m => m.refId)
        return `${g.trigger!.label}: ${g.mounts.map(m => m.blockId).join(' + ')}${sent.length && sent.length < g.mounts.length ? ` (chỉ ${uniq(sent).join(', ')} gửi request)` : ''}`
      }).join(' · ') + (multi.length > 6 ? ` · và ${multi.length - 6} lần nữa` : '') + '. Xem bảng Lượt gắn block.',
    })
  }

  // One screen asking for two different ref_ids
  for (const g of mixedRefIds(calls, entries.filter(e => isNavigation(e) || isClick(e)).map(e => e.time))) {
    out.push({
      level: 'warning',
      title: `${g.screen} gọi ${g.refIds.length} ref_id khác nhau lúc ${g.calls[0].startClock.slice(0, 8)}.`,
      text: g.calls.map(c => `${c.startClock.slice(0, 12)} ${c.refId}${c.blockId ? ' (' + c.blockId + ')' : ''}`).join(' · ')
        + '. Giữa các lệnh gọi không có dòng chuyển màn hình nào. Thường mỗi màn hình chỉ dùng một ref_id.',
    })
  }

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
    out.push({ level: 'warning', title: `${slow.length} block mất hơn 3 giây.`, text: slow.map(c => `${c.blockId} ${s(c.totalMs!)}`).join(' · ') + (slow.some(c => c.requestEntry === undefined) ? '. Không thấy request của các block này, có thể block chỉ tải khi cuộn tới.' : '') })
  }

  // Waiting before the request leaves (init or mount → sign)
  const slowPrep = calls.filter(c => c.segments.some(g => g.kind === 'prep' && g.ms >= 1000))
  if (slowPrep.length) {
    out.push({ level: 'warning', title: `${slowPrep.length} lần chờ hơn 1 giây trước khi gửi request.`, text: slowPrep.map(c => `${c.blockId || c.refId} lúc ${c.startClock.slice(0, 8)}: ${s(c.segments.find(g => g.kind === 'prep')!.ms)}`).join(' · ') + '. Tính từ cornerstone::init (hoặc lúc gắn block) tới dòng ký request (MMS sign).' })
  }

  // Backend errors reported by ops_receive_be
  const backendErrors = calls.filter(c => c.backend && c.result === 'error' && c.backend.errorCode && c.backend.errorCode !== '0')
  if (backendErrors.length) {
    out.push({ level: 'danger', title: `${backendErrors.length} lần backend trả mã lỗi.`, text: backendErrors.map(c => `${c.blockId || c.refId}: error_code ${c.backend!.errorCode}`).join(' · ') })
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
    out.push({ level: 'info', title: `${unknown.length} request không có log phản hồi.`, text: [...new Set(unknown.map(c => c.service))].join(', ') + '. Không có View Response hay cornerstone::parsedData sau các request này.' })
  }

  // The Cornerstone widget bundle reporting 0 ms
  const zero = entries.filter(e => e.kind === 'load' && e.message.includes('[vn.momo.cornerstone]') && /Load time: 0 ms/.test(e.message))
  if (zero.length) out.push({ level: 'info', title: 'Widget vn.momo.cornerstone báo "Load time: 0 ms".', text: `${zero.length} lần. Có thể chỉ số này đang đo sai; xem các dòng BundleLoad quanh ${zero[0].clock}.` })

  return out
}

export type CnsLineTone = 'req' | 'res' | 'sdk' | 'send' | 'be' | 'screen' | 'error'

/** What a line means in a Cornerstone call, for tags in the call detail and the log viewer. */
export function cnsLineRole(e: LogEntry): { label: string, tone: CnsLineTone } | null {
  if (isCnsRequest(e)) return { label: 'Request', tone: 'req' }
  const sdk = SDK_LINE.exec(e.message)
  if (sdk) {
    if (sdk[1] === 'parsedData') return { label: 'Response', tone: 'res' }
    return { label: `SDK ${sdk[1]}`, tone: 'sdk' }
  }
  const widget = e.appId === 'vn.momo.cornerstone' ? WIDGET_LINE.exec(e.message) : null
  if (widget) return { label: widget[1] === 'CORNERSTONE API' ? 'Widget API' : 'Widget', tone: widget[1] === 'CORNERSTONE API' && e.message.includes('response') ? 'res' : 'sdk' }
  if (e.kind === 'cns') {
    if (/View Error Response/.test(e.message)) return { label: 'SDK lỗi', tone: 'error' }
    if (/View Success Response/.test(e.message)) return { label: 'SDK xong', tone: 'res' }
    return { label: 'SDK', tone: 'sdk' }
  }
  if (e.modules.includes('MMS') && e.message.includes('sign request:') && CNS_PATH.test(e.message)) return { label: 'Gửi đi', tone: 'send' }
  if (e.modules.includes('MoMoTracker') && /ops_receive_be/.test(e.message)) return { label: 'Tracking BE', tone: 'be' }
  if (e.kind === 'screen') return { label: 'Màn hình', tone: 'screen' }
  return null
}

/** A short line for a cornerstone:: SDK entry: what was asked for, or what came back. */
export function sdkSummary(e: LogEntry): string {
  const widget = e.appId === 'vn.momo.cornerstone' ? WIDGET_LINE.exec(e.message) : null
  if (widget) return e.message.slice(widget[0].length).trim().slice(0, 220)
  const name = SDK_LINE.exec(e.message)?.[1]
  const p = extractPayload(e.message)
  if (!name || !isObj(p)) return e.message.slice(0, 200)
  if (name === 'init') return ['ref_id ' + (str(p.ref_id) || '—'), str(p.blockId) && 'blockId ' + str(p.blockId), str(p.version) && 'version ' + str(p.version), str(p.api_version)].filter(Boolean).join(' · ')
  if (name === 'parsedData') {
    const list = (v: unknown) => (Array.isArray(v) ? v : [])
    const blocks = [...list(p.first_loads), ...list(p.lazy_loads)].map(b => (isObj(b) ? str(b.block_id) || str(b.templateType) || str(b.type) : '')).filter(Boolean)
    return `first_loads ${list(p.first_loads).length} · lazy_loads ${list(p.lazy_loads).length}${blocks.length ? ' · ' + [...new Set(blocks)].slice(0, 6).join(', ') : ''}${p['(log bị cắt)'] ? ' · log bị cắt' : ''}`
  }
  if (name === 'tracking') {
    const events = Array.isArray(p.events) ? p.events : []
    const names = events.map(ev => (isObj(ev) && isObj(ev.trackify) ? str(ev.trackify.component_name) || str(ev.trackify.app_id) : '')).filter(Boolean)
    return `${events.length} sự kiện${names.length ? ' · ' + [...new Set(names)].slice(0, 4).join(', ') : ''}`
  }
  return e.message.slice(0, 200)
}
