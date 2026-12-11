// Turn a parsed feedback log into the facts the overview page shows.
// Every name and code comes from the log; anything inferred is marked `inferred: true`.
import { extractPayload, parseKvMap, type LogEntry, type ParsedLog } from './parse'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')

export interface FeedbackInfo {
  entryIndex: number
  text: string
  screenId: string
  featureCode: string
  miniAppId: string
  label: string
  labelId: string
  typeLevel3: string
  issueType: string
  source: string
}

export interface DeviceInfo {
  deviceName: string
  os: string
  appCode: string
  appVersion: string
  memoryTotalGb?: number
  memoryFreeGb?: number
  network: string
  locationPermission: string
}

export interface JourneyStop {
  entryIndex: number
  time: number
  clock: string
  /** Display name: props.name.vi for an opened mini app, screen_name for a screen. */
  name: string
  appId: string
  code: string
  type: 'open' | 'screen'
  /** Until the next stop (or the end of the log). */
  durationMs: number
}

export type Severity = 'high' | 'medium' | 'low'

export interface Issue {
  id: string
  title: string
  severity: Severity
  appId: string
  appName: string
  firstTime: number
  firstClock: string
  lastClock: string
  count: number
  desc: string
  evidence: string
  entryIndexes: number[]
  /** True when the issue is a guess (for example a long silence after a request). */
  inferred: boolean
}

export interface MiniAppRow {
  appId: string
  name: string
  build: string
  loadTimesMs: number[]
  cnsPackages: string[]
  lines: number
}

export interface ApiRow { path: string, count: number }

export interface LogOverview {
  feedback?: FeedbackInfo
  device: DeviceInfo
  startTime: number
  endTime: number
  startClock: string
  endClock: string
  lineCount: number
  noiseCount: number
  importantCount: number
  maskedCount: number
  batches: number
  /** appId → props.name.vi from "start miniapp with props". */
  appNames: Record<string, string>
  /** Where the feedback screen was opened from: sourceFromForTracking on the feedback/helpcenter open. */
  feedbackSource?: { from: string, appId: string }
  journey: JourneyStop[]
  issues: Issue[]
  miniApps: MiniAppRow[]
  apis: ApiRow[]
  requestCount: number
}

export function shortAppId(appId: string) {
  return appId.replace(/^vn\.momo\./, '')
}

/** "Ví Trả Sau" when the log gave a name, otherwise the short app id. */
export function appLabel(names: Record<string, string>, appId: string) {
  return names[appId] || shortAppId(appId) || 'Không rõ'
}

function nameOf(props: Obj): string {
  const name = props.name
  if (isObj(name)) return str(name.vi) || str(name.en)
  return str(name)
}

function collectAppNames(entries: LogEntry[]): Record<string, string> {
  const names: Record<string, string> = {}
  for (const e of entries) {
    if (e.kind !== 'open' && !(e.kind === 'app' && e.message.includes('props: {'))) continue
    const props = extractPayload(e.message)
    if (!isObj(props)) continue
    const appId = str(props.appId) || e.appId || ''
    const name = nameOf(props)
    if (appId && name && !names[appId]) names[appId] = name
  }
  return names
}

function findFeedback(entries: LogEntry[]): FeedbackInfo | undefined {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]
    if (e.kind !== 'feedback') continue
    const p = extractPayload(e.message)
    if (!isObj(p)) continue
    const extra = isObj(p.extraData) ? p.extraData : {}
    return {
      entryIndex: e.index,
      text: str(p.issueDesc).trim(),
      screenId: str(p.screenId),
      featureCode: str(p.featureCode),
      miniAppId: str(p.miniAppId),
      label: str(p.issueSuggestLabel),
      labelId: str(p.issueSuggestId),
      typeLevel3: str(p.typeLevel3),
      issueType: str(extra.issueType),
      source: str(p.source),
    }
  }
  return undefined
}

function findDevice(entries: LogEntry[]): DeviceInfo {
  const d: DeviceInfo = { deviceName: '', os: '', appCode: '', appVersion: '', network: '', locationPermission: '' }
  for (const e of entries) {
    if (e.http) {
      const body = e.http.body
      const header = e.http.header
      if (!d.deviceName && isObj(body) && str(body.deviceName)) d.deviceName = str(body.deviceName)
      if (header) {
        if (!d.os && str(header.device_os)) d.os = str(header.device_os)
        if (!d.appCode && str(header.app_code)) d.appCode = str(header.app_code)
        if (!d.appVersion && str(header.app_version)) d.appVersion = str(header.app_version)
      }
      if (!d.network) d.network = /"network_type"\s*:\s*"([^"]+)"/.exec(e.message)?.[1] ?? ''
      if (!d.locationPermission) d.locationPermission = /"permission_location"\s*:\s*"([^"]+)"/.exec(e.message)?.[1] ?? ''
    }
    if (d.memoryTotalGb === undefined) {
      const m = /total memory -> ([\d.]+) \| available memory -> ([\d.]+)/.exec(e.message)
      if (m) { d.memoryTotalGb = Number(m[1]); d.memoryFreeGb = Number(m[2]) }
    }
  }
  return d
}

function buildJourney(entries: LogEntry[], names: Record<string, string>, endTime: number): JourneyStop[] {
  const stops: JourneyStop[] = []
  const TRACKED = /event: (trail_start|auto_screen_navigated) \| params: (\{.*)/
  for (const e of entries) {
    // MoMoTracker (app 5.19+): trail_start opens a mini app, auto_screen_navigated is a screen
    const t = e.kind === 'open' || e.kind === 'screen' || !e.modules.includes('MoMoTracker') ? null : TRACKED.exec(e.message)
    if (t) {
      const q = parseKvMap(t[2])
      const appId = q ? str(q.app_id) : ''
      if (!appId) continue
      if (t[1] === 'trail_start') {
        if (stops.some(s => s.type === 'open' && s.appId === appId && e.time - s.time < 2000)) continue
        stops.push({ entryIndex: e.index, time: e.time, clock: e.clock, name: appLabel(names, appId), appId, code: '', type: 'open', durationMs: 0 })
      } else {
        const screen = str(q!.screen_name)
        // The same screen from onFocusTrack a moment before or after: one stop
        if (stops.slice(-3).some(s => s.type === 'screen' && s.appId === appId && s.name === screen && Math.abs(e.time - s.time) < 1500)) continue
        stops.push({ entryIndex: e.index, time: e.time, clock: e.clock, name: screen || appLabel(names, appId), appId, code: '', type: 'screen', durationMs: 0 })
      }
      continue
    }
    const p = e.kind === 'open' || e.kind === 'screen' ? extractPayload(e.message) : undefined
    if (!isObj(p)) continue
    if (e.kind === 'open') {
      const appId = str(p.appId)
      const name = nameOf(p) || appLabel(names, appId)
      const code = str(p.code) || str(p.featureCode)
      const last = stops[stops.length - 1]
      if (last && last.appId === appId && last.code === code && e.time - last.time < 2000) continue
      // trail_start of the same open, logged just before
      const twin = stops.find(s => s.type === 'open' && s.appId === appId && !s.code && Math.abs(e.time - s.time) < 2000)
      if (twin) { Object.assign(twin, { name, code }); continue }
      stops.push({ entryIndex: e.index, time: e.time, clock: e.clock, name, appId, code, type: 'open', durationMs: 0 })
    } else {
      const appId = str(p.app_id)
      const screen = str(p.screen_name)
      const code = str(p.feature_code)
      const last = stops[stops.length - 1]
      if (last && last.type === 'screen' && last.name === screen && last.appId === appId) continue
      const echo = stops.slice(-3).find(s => s.type === 'screen' && s.appId === appId && s.name === screen && Math.abs(e.time - s.time) < 1500)
      if (echo) { if (!echo.code) echo.code = code; continue }
      stops.push({ entryIndex: e.index, time: e.time, clock: e.clock, name: screen || appLabel(names, appId), appId, code, type: 'screen', durationMs: 0 })
    }
  }
  stops.sort((a, b) => a.time - b.time)
  // trail_start also fires for the MoMo shell and for background trails: keep it only when a screen of that app follows
  const kept = stops.filter((s, i) => {
    if (s.type !== 'open' || s.code) return true
    if (s.appId === 'vn.momo.platform') return false
    const next = stops.slice(i + 1).find(x => x.type === 'screen')
    return !!next && next.appId === s.appId && next.time - s.time <= 5000
  })
  stops.length = 0
  stops.push(...kept)
  stops.forEach((s, i) => { s.durationMs = Math.max(0, (stops[i + 1]?.time ?? endTime) - s.time) })
  return stops
}

function issueFrom(id: string, list: LogEntry[], names: Record<string, string>, fields: Omit<Issue, 'id' | 'firstTime' | 'firstClock' | 'lastClock' | 'count' | 'entryIndexes' | 'appName' | 'evidence'> & { evidence?: string }): Issue {
  const first = list[0]
  const last = list[list.length - 1]
  return {
    id,
    appName: fields.appId ? appLabel(names, fields.appId) : '',
    firstTime: first.time,
    firstClock: first.clock,
    lastClock: last.clock,
    count: list.length,
    entryIndexes: list.map(e => e.index),
    evidence: fields.evidence ?? first.message.slice(0, 400),
    ...fields,
  }
}

const SEVERITY_RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 }

function findIssues(entries: LogEntry[], names: Record<string, string>, feedbackAppId: string): Issue[] {
  const issues: Issue[] = []
  const group = <K extends string>(list: LogEntry[], key: (e: LogEntry) => K) => {
    const map = new Map<K, LogEntry[]>()
    for (const e of list) map.set(key(e), [...(map.get(key(e)) ?? []), e])
    return map
  }

  // 1. Business errors a mini app reported (shown to the user as an error message)
  const tracking = entries.filter(e => e.kind === 'tracking' && /"errorCode"\s*:\s*[1-9]/.test(e.message))
  for (const [appId, list] of group(tracking, e => e.appId ?? '')) {
    const codes = [...new Set(list.map(e => str((extractPayload(e.message) as Obj | undefined)?.errorCode)).filter(Boolean))]
    const messages = [...new Set(list.map(e => str((extractPayload(e.message) as Obj | undefined)?.message)).filter(Boolean))]
    issues.push(issueFrom(`tracking:${appId}`, list, names, {
      title: `${appLabel(names, appId)} báo lỗi ${codes.join(', ')}`,
      severity: 'high', appId, inferred: false,
      desc: messages.slice(0, 2).map(m => `"${m}"`).join(' · '),
    }))
  }

  // 2. Cornerstone blocks that got an error response
  const cnsErrors = entries.filter(e => e.kind === 'cns' && e.message.includes('View Error Response'))
  for (const [key, list] of group(cnsErrors, e => `${e.appId ?? ''}|${/blockId=([\w-]+)/.exec(e.message)?.[1] ?? ''}`)) {
    const [appId, blockId] = key.split('|')
    issues.push(issueFrom(`cns:${key}`, list, names, {
      title: `Block Cornerstone ${blockId || ''} trả lỗi`.replace('  ', ' '),
      severity: 'high', appId, inferred: false,
      desc: `${list.length} lần View Error Response trong ${appLabel(names, appId)}. Xem tab Cornerstone để biết package và thời gian.`,
    }))
  }

  // 3. ERROR lines, grouped by module
  const errors = entries.filter(e => e.level === 'ERROR')
  for (const [module, list] of group(errors, e => e.modules[e.modules.length - 1] ?? e.appId ?? 'Không rõ')) {
    issues.push(issueFrom(`error:${module}`, list, names, {
      title: `Lỗi ở ${module}`,
      severity: 'medium', appId: list[0].appId ?? '', inferred: false,
      desc: `${list.length} dòng mức ERROR.`,
    }))
  }

  // 4. Long silence right after a request: the app may be waiting on that API (a guess)
  for (let i = 0; i < entries.length - 1; i++) {
    const e = entries[i]
    const gap = entries[i + 1].time - e.time
    // Only when the silence ends in an error; a pause alone is usually the user reading
    const next = entries[i + 1]
    if (e.kind === 'http' && gap >= 10000 && (next.level === 'ERROR' || next.kind === 'tracking')) {
      issues.push(issueFrom(`gap:${e.index}`, [e, entries[i + 1]], names, {
        title: `Không có log trong ${(gap / 1000).toFixed(1).replace('.', ',')} s sau một request`,
        severity: 'medium', appId: '', inferred: true,
        desc: `Sau request ${e.http?.path ?? ''} log im lặng ${(gap / 1000).toFixed(1).replace('.', ',')} giây. Có thể app đang chờ API này, hoặc người dùng không thao tác. Log không ghi response nên chưa chắc.`,
        evidence: `${e.clock} ${e.http?.method ?? ''} ${e.http?.url ?? ''}\n${entries[i + 1].clock} ${entries[i + 1].message.slice(0, 200)}`,
      }))
    }
  }

  // 5. Mini app version check failed on the server
  const version = entries.filter(e => e.kind === 'version')
  if (version.length) {
    const apps = [...new Set(version.map(e => /\[(vn\.momo\.[\w.]+)\]/.exec(e.message)?.[1] ?? '').filter(Boolean))]
    const reason = /error (\d+ - \w+ [^-]+)/.exec(version[0].message)?.[1]?.trim() ?? ''
    issues.push(issueFrom('version', version, names, {
      title: `Kiểm tra bản mới của ${apps.length} mini app bị lỗi`,
      severity: 'low', appId: '', inferred: false,
      desc: `${reason ? reason + '. ' : ''}Mini app: ${apps.map(shortAppId).join(', ')}.`,
    }))
  }

  // Issues in the mini app the feedback was sent from go first
  return issues.sort((a, b) =>
    Number(b.appId === feedbackAppId) - Number(a.appId === feedbackAppId)
    || SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]
    || a.firstTime - b.firstTime)
}

function buildMiniApps(entries: LogEntry[], names: Record<string, string>): MiniAppRow[] {
  const rows = new Map<string, MiniAppRow>()
  const row = (appId: string) => {
    let r = rows.get(appId)
    if (!r) { r = { appId, name: names[appId] ?? '', build: '', loadTimesMs: [], cnsPackages: [], lines: 0 }; rows.set(appId, r) }
    return r
  }
  for (const e of entries) {
    if (e.appId) {
      const r = row(e.appId)
      r.lines++
      if (e.build && !r.build) r.build = e.build
      const pkg = /"packageVersion"\s*:\s*"([^"]+)"/.exec(e.message)?.[1]
      if (pkg && !r.cnsPackages.includes(pkg)) r.cnsPackages.push(pkg)
    }
    if (e.kind === 'load') {
      const appId = /\[(vn\.momo\.[\w.]+)\]/.exec(e.message)?.[1]
      const ms = Number(/Load time: (\d+) ms/.exec(e.message)?.[1])
      if (appId && Number.isFinite(ms)) row(appId).loadTimesMs.push(ms)
    }
    if (e.kind === 'open') {
      const p = extractPayload(e.message)
      if (isObj(p) && str(p.appId)) row(str(p.appId))
    }
  }
  return [...rows.values()].filter(r => r.appId !== 'vn.momo.platform' || r.loadTimesMs.length)
}

function buildApis(entries: LogEntry[]): ApiRow[] {
  const counts = new Map<string, number>()
  for (const e of entries) if (e.http) counts.set(e.http.path, (counts.get(e.http.path) ?? 0) + 1)
  return [...counts.entries()].map(([path, count]) => ({ path, count })).sort((a, b) => b.count - a.count)
}

function findFeedbackSource(entries: LogEntry[]) {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]
    if (e.kind !== 'open') continue
    const p = extractPayload(e.message)
    if (!isObj(p)) continue
    const from = str(p.sourceFromForTracking)
    const appId = str(p.sourceAppIdFromForTracking)
    if (from && from !== 'deeplink' && from !== 'null') return { from, appId }
  }
  return undefined
}

export function analyzeLog(parsed: ParsedLog): LogOverview {
  const { entries } = parsed
  const first = entries[0]
  const last = entries[entries.length - 1]
  const names = collectAppNames(entries)
  const feedback = findFeedback(entries)
  const endTime = last?.time ?? 0
  return {
    feedback,
    device: findDevice(entries),
    startTime: first?.time ?? 0,
    endTime,
    startClock: first?.clock ?? '',
    endClock: last?.clock ?? '',
    lineCount: entries.length,
    noiseCount: entries.filter(e => e.noise).length,
    importantCount: entries.filter(e => e.important).length,
    maskedCount: parsed.maskedCount,
    batches: parsed.batches,
    appNames: names,
    feedbackSource: findFeedbackSource(entries),
    journey: buildJourney(entries, names, endTime),
    issues: findIssues(entries, names, feedback?.miniAppId ?? ''),
    miniApps: buildMiniApps(entries, names),
    apis: buildApis(entries),
    requestCount: entries.filter(e => e.http).length,
  }
}

/** 1.234 / 0,44 s / 10 phút 34 giây: Vietnamese number formats. */
export const fmt = {
  int: (n: number) => n.toLocaleString('vi-VN'),
  ms: (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10000 ? 1 : 2).replace('.', ',')} s` : `${Math.round(ms)} ms`),
  duration: (ms: number) => {
    const s = Math.round(ms / 1000)
    const m = Math.floor(s / 60)
    return m ? `${m} phút ${s % 60} giây` : `${s} giây`
  },
  gb: (n?: number) => (n === undefined ? '' : n.toFixed(1).replace('.', ',')),
}
