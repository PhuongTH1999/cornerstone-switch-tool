// Parse the log file attached to a user feedback (`<feedbackId>_<time>_log.yml`).
// Despite the extension it is plain text, one entry per line:
//   2026-12-10 23:39:02:168 GMT+07:00 WARNING [Module: [MiniAppFlow]] [Module: RNAppContainerView] message
//   2026-12-10 23:39:02:168 GMT+07:00 WARNING [AppID: vn.momo.paylaterverse] [BuildNumber: 2157] message
// with "-------------------- LOGGER: END OF BATCH --------------------" between upload batches.
import { MASK, maskSecrets } from './mask'

export type LogKind =
  | 'feedback' // MiniAppErrorContext report error: what the user sent
  | 'open' // start miniapp with props
  | 'screen' // onFocusTrack
  | 'http' // [Module: HTTP] request
  | 'cns' // Cornerstone SDK: miniapp-cnssdk-logger inside a mini app, or [Method: CORNERSTONE] cornerstone::init|parsedData|tracking
  | 'tracking' // MINIAPP_TRACKING_EVENT (business error shown to the user)
  | 'load' // onRenderedState done! Load time
  | 'version' // checkUpdatedVersion error
  | 'error' // level ERROR
  | 'app' // any other line written by a mini app
  | 'system' // any other line written by the native app

export interface HttpInfo {
  method: string
  url: string
  /** Host + path, no query. */
  path: string
  body: unknown
  header: Record<string, unknown> | null
  exception: string
}

export interface LogEntry {
  /** Position in entries. */
  index: number
  /** 1-based line number in the file. */
  line: number
  /** Epoch ms (UTC). */
  time: number
  /** Clock time as written in the log, HH:mm:ss.SSS. */
  clock: string
  level: string
  modules: string[]
  flow?: string
  appId?: string
  build?: string
  /** Every mini app the line is about: its own [AppID: x], or [x], appId=x, app_id=x, map_appId in a header, x[…], trackingParams = x. */
  apps: string[]
  /** A service that writes its own lines as [Method: NAME] without a URL, e.g. CORNERSTONE. */
  service?: string
  /** Text after the [Key: value] prefix, masked. */
  message: string
  /** Whole line, masked. */
  raw: string
  batch: number
  kind: LogKind
  /** Shown by the "Quan trọng" filter. */
  important: boolean
  /** Engine chatter (bundle loading, executors, timeouts) hidden by "Ẩn log nền". */
  noise: boolean
  http?: HttpInfo
}

export interface ParsedLog {
  entries: LogEntry[]
  /** Number of LOGGER: END OF BATCH separators + 1. */
  batches: number
  /** Values hidden by maskSecrets. */
  maskedCount: number
  /** Lines that are neither an entry, a separator, nor blank. They are appended to the entry above. */
  continuationLines: number
  timezone: string
}

const LINE = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)[:.](\d{1,3}) GMT([+-])(\d\d):?(\d\d)\s+([A-Z]+)\s+(.*)$/
const BATCH = /LOGGER: END OF BATCH/

/** Native modules whose lines are engine chatter, unless they say something more specific. */
const NOISE_MODULES = new Set([
  'MiniAppFlow', 'BundleLoader', 'Executor', 'TimeoutWaiting', 'MiniAppHelper', 'MiniAppRepository', 'MiniAppVersionRepository',
  'PreloadMiniAppEngine', 'MMContainerManager', 'MMContainerJS', 'RNAppContainerView', 'NativeBridge', 'CommonDelegator',
  'BackgroundFetchEngine', 'FeatureDefaultInfo', 'CacheStorage', 'MemoryAnalyzer',
])

/** Read one bracket group starting at s[i] === '[', allowing nested brackets. Returns the inside and the index after ']'. */
function readBracket(s: string, i: number): [string, number] | null {
  let depth = 0
  for (let j = i; j < s.length; j++) {
    if (s[j] === '[') depth++
    else if (s[j] === ']') {
      depth--
      if (depth === 0) return [s.slice(i + 1, j), j + 1]
    }
  }
  return null
}

const PREFIX_KEYS = ['Module', 'Flow', 'AppID', 'BuildNumber', 'Method', 'URL']

function readPrefix(rest: string) {
  const out = { modules: [] as string[], flow: undefined as string | undefined, appId: undefined as string | undefined, build: undefined as string | undefined, method: undefined as string | undefined, url: undefined as string | undefined }
  let i = 0
  while (i < rest.length) {
    while (rest[i] === ' ') i++
    if (rest[i] !== '[') break
    const group = readBracket(rest, i)
    if (!group) break
    const [inside, next] = group
    const colon = inside.indexOf(': ')
    const key = colon > 0 ? inside.slice(0, colon) : ''
    if (!PREFIX_KEYS.includes(key)) break
    const value = inside.slice(colon + 2).replace(/^\[(.*)\]$/, '$1').trim()
    if (key === 'Module') out.modules.push(value)
    else if (key === 'Flow') out.flow = value
    else if (key === 'AppID') out.appId = value
    else if (key === 'BuildNumber') out.build = value
    else if (key === 'Method') out.method = value
    else if (key === 'URL') out.url = value
    i = next
  }
  return { ...out, message: rest.slice(i).trim() }
}

/** The balanced {...} or [...] that starts at s[i]; quotes are respected. */
export function balanced(s: string, i: number): string | null {
  const open = s[i]
  const close = open === '{' ? '}' : open === '[' ? ']' : ''
  if (!close) return null
  let depth = 0
  let quote = false
  for (let j = i; j < s.length; j++) {
    const c = s[j]
    if (quote) {
      if (c === '\\') j++
      else if (c === '"') quote = false
      continue
    }
    if (c === '"') quote = true
    else if (c === '{' || c === '[') depth++
    else if (c === '}' || c === ']') {
      depth--
      if (depth === 0) return s.slice(i, j + 1)
    }
  }
  return null
}

/** JSON.parse, or undefined. The app's own logger replaces some "key":"value" pairs with a bare "****"; those are repaired first. */
export function tryJson(text: string | null | undefined): unknown {
  if (!text) return undefined
  try { return JSON.parse(text) } catch { /* try the repaired text */ }
  if (!text.includes('****')) return undefined
  let n = 0
  // "****" or a bare **** standing where a whole "key":"value" pair was
  const repaired = text.replace(/([{,]\s*)("?)\*{4}\2(?=\s*[,}])/g, (_m, lead: string) => `${lead}"****${++n}":"${MASK}"`)
  try { return JSON.parse(repaired) } catch { return undefined }
}

function scalar(raw: string): unknown {
  const v = raw.trim()
  if (v === 'null') return null
  if (v === 'true') return true
  if (v === 'false') return false
  if (/^-?\d+(\.\d+)?$/.test(v) && v.length < 16) return Number(v)
  return v
}

/**
 * Parse a Java/Kotlin toString map: {a=b, c={d=e}, f=[x, y], g={"json":1}}.
 * Values may contain spaces and commas; a comma only ends a value when "key=" follows.
 */
export function parseKvMap(text: string): Record<string, unknown> | null {
  if (!text.startsWith('{')) return null
  let i = 0
  const s = text

  function value(inList: boolean): unknown {
    if (s[i] === '{' && s[i + 1] === '"') {
      const block = balanced(s, i)
      const parsed = tryJson(block)
      if (block && parsed !== undefined) { i += block.length; return parsed }
    }
    if (s[i] === '{') return map()
    if (s[i] === '[' && !inList) return list()
    const start = i
    let depth = 0
    while (i < s.length) {
      const c = s[i]
      if (c === '(' ) depth++
      else if (c === ')') depth = Math.max(0, depth - 1)
      else if (depth === 0 && (c === '}' || c === ']')) {
        // A closing bracket ends the value only if it closes our container
        if ((c === '}' && !inList) || (c === ']' && inList)) break
      } else if (depth === 0 && c === ',' && s[i + 1] === ' ') {
        if (inList) break
        if (/^[A-Za-z_$][\w$.-]*=/.test(s.slice(i + 2, i + 80))) break
      }
      i++
    }
    return scalar(s.slice(start, i))
  }

  function list(): unknown[] {
    const out: unknown[] = []
    i++ // [
    while (i < s.length && s[i] !== ']') {
      out.push(value(true))
      if (s[i] === ',') i += 2
    }
    i++ // ]
    return out
  }

  function map(): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    i++ // {
    while (i < s.length && s[i] !== '}') {
      const eq = s.indexOf('=', i)
      if (eq < 0) { i = s.length; break }
      const key = s.slice(i, eq).trim()
      i = eq + 1
      out[key] = value(false)
      if (s[i] === ',') i += 2
    }
    i++ // }
    return out
  }

  try {
    const result = map()
    return Object.keys(result).length ? result : null
  } catch {
    return null
  }
}

export const TRUNCATED_KEY = '(log bị cắt)'

/**
 * JSON that the app's logger cut off (lines over 5000 characters): keep every complete value, close the open brackets.
 * Adds TRUNCATED_KEY to the top object so the reader knows the rest is missing.
 */
export function tryTruncatedJson(text: string): unknown {
  const first = text[0]
  if (first !== '{' && first !== '[') return undefined
  const stack: string[] = []
  let quote = false
  let cut = -1
  let closers = ''
  for (let j = 0; j < text.length; j++) {
    const c = text[j]
    if (quote) {
      if (c === '\\') j++
      else if (c === '"') quote = false
      continue
    }
    if (c === '"') quote = true
    else if (c === '{') stack.push('}')
    else if (c === '[') stack.push(']')
    else if (c === '}' || c === ']') {
      stack.pop()
      if (!stack.length) return tryJson(text.slice(0, j + 1))
      cut = j + 1
      closers = [...stack].reverse().join('')
    } else if (c === ',') {
      // Everything before a comma outside a string is complete
      cut = j
      closers = [...stack].reverse().join('')
    }
  }
  if (cut < 0) return undefined
  const value = tryJson(text.slice(0, cut) + closers)
  if (value && typeof value === 'object' && !Array.isArray(value)) (value as Record<string, unknown>)[TRUNCATED_KEY] = 'phần sau không có trong file log'
  return value
}

/** The first {...} payload of a message, as JSON or a Java map. */
export function extractPayload(message: string): unknown {
  for (let i = message.indexOf('{'); i >= 0; i = message.indexOf('{', i + 1)) {
    const block = balanced(message, i)
    if (!block) {
      if (message[i + 1] === '"') {
        const json = tryTruncatedJson(message.slice(i))
        if (json !== undefined) return json
      }
      // Long lines are cut by the app's logger, so the map never closes: read what is there
      const partial = parseKvMap(message.slice(i))
      if (partial) return partial
      continue
    }
    if (block.length < 3) continue
    const json = tryJson(block)
    if (json !== undefined) return json
    const map = parseKvMap(block)
    if (map) return map
  }
  return undefined
}

function between(s: string, start: string, end: string): string | null {
  const a = s.indexOf(start)
  if (a < 0) return null
  const b = s.indexOf(end, a + start.length)
  return s.slice(a + start.length, b < 0 ? undefined : b)
}

function parseHttp(message: string, method = '', url = ''): HttpInfo {
  const bodyText = between(message, '--body: ', ' --encryptedBody')
  const headerText = between(message, '--header: ', ']--exception')
  const exception = (between(message, '--exception: ', '\n') ?? '').trim()
  let path = url
  try { const u = new URL(url); path = u.host + u.pathname } catch { path = url.split('?')[0] }
  const header = tryJson(headerText?.trim())
  return {
    method, url, path,
    body: tryJson(bodyText?.trim()) ?? (bodyText?.trim() || null),
    header: header && typeof header === 'object' ? header as Record<string, unknown> : null,
    exception,
  }
}

function classify(e: Omit<LogEntry, 'kind' | 'important' | 'noise'>): { kind: LogKind, important: boolean, noise: boolean } {
  const m = e.message
  const has = (name: string) => e.modules.includes(name)
  let kind: LogKind
  if (has('MiniAppErrorContext') && m.includes('report error')) kind = 'feedback'
  else if (m.includes('[onFocusTrack]')) kind = 'screen'
  else if (m.includes('start miniapp with props: {')) kind = 'open'
  else if (has('HTTP')) kind = 'http'
  else if (m.includes('miniapp-cnssdk-logger') || /^cornerstone::\w+/.test(m)) kind = 'cns'
  else if (m.includes('[MINIAPP_TRACKING_EVENT]')) kind = 'tracking'
  else if (m.includes('onRenderedState done! Load time')) kind = 'load'
  else if (m.includes('checkUpdatedVersion error')) kind = 'version'
  else if (e.level === 'ERROR') kind = 'error'
  else if (e.appId) kind = 'app'
  else kind = 'system'

  const important = kind === 'feedback' || kind === 'open' || kind === 'screen' || kind === 'tracking' || kind === 'load'
    || kind === 'error' || kind === 'http' || (kind === 'cns' && /Error|package_version_metric|Success|^cornerstone::(init|parsedData)/.test(m))
  // A service writing its own lines is never background chatter
  const noise = kind === 'system' && !e.service && (e.modules.length === 0 || e.modules.some(name => NOISE_MODULES.has(name)))
  return { kind, important, noise }
}

const pad = (n: string, len: number) => n.padStart(len, '0')

const APP_ID = 'vn\\.momo\\.[\\w-]+(?:\\.[\\w-]+)*'
const APP_REFS = [
  new RegExp(`\\[(${APP_ID})\\]`, 'g'),
  new RegExp(`(?<![\\w.])(?:appId|app_id|map_appId)=(${APP_ID})`, 'g'),
  new RegExp(`"(?:appId|app_id|map_appId)"\\s*:\\s*"(${APP_ID})"`, 'g'),
  new RegExp(`(?:^|\\s)(${APP_ID})\\[`, 'g'),
  new RegExp(`trackingParams = (${APP_ID})`, 'g'),
]

/** Mini apps a line is about. sourceAppIdFromForTracking (the app that opened it) does not count. */
/**
 * The mini app an id belongs to. Widgets and flows live under their app
 * (vn.momo.newsfeed.FeedComponentWidget, vn.momo.platform.authentication),
 * so they fold into it. Only web games keep two levels (vn.momo.web.mega26):
 * each one is its own mini app with its own name.
 */
export function miniAppOf(id: string): string {
  const m = /^(vn\.momo\.([\w-]+))\.([\w-]+)/.exec(id)
  if (!m) return id
  return m[2] === 'web' ? `${m[1]}.${m[3]}` : m[1]
}

export function appsOf(text: string, own?: string): string[] {
  const out = new Set<string>(own ? [miniAppOf(own)] : [])
  for (const re of APP_REFS) for (const m of text.matchAll(re)) if (!m[1].startsWith('vn.momo.core.')) out.add(miniAppOf(m[1]))
  return [...out]
}

export function parseLog(text: string): ParsedLog {
  const lines = text.split(/\r?\n/)
  const entries: LogEntry[] = []
  let batch = 1
  let maskedCount = 0
  let continuationLines = 0
  let timezone = ''

  lines.forEach((rawLine, i) => {
    if (BATCH.test(rawLine)) { batch++; return }
    const m = LINE.exec(rawLine)
    if (!m) {
      if (!rawLine.trim()) return
      continuationLines++
      const prev = entries[entries.length - 1]
      if (prev) {
        const masked = maskSecrets(rawLine)
        maskedCount += masked.count
        prev.raw += '\n' + masked.text
        prev.message += '\n' + masked.text
      }
      return
    }
    const [, y, mo, d, h, mi, s, msRaw, sign, tzh, tzm, level, rest] = m
    const ms = pad(msRaw, 3)
    const offset = (sign === '-' ? -1 : 1) * (Number(tzh) * 60 + Number(tzm))
    const time = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s, +ms) - offset * 60000
    if (!timezone) timezone = `GMT${sign}${tzh}:${tzm}`
    const prefix = readPrefix(rest)
    const masked = maskSecrets(rawLine)
    const maskedMessage = maskSecrets(prefix.message)
    maskedCount += masked.count
    const base = {
      index: entries.length,
      line: i + 1,
      time,
      clock: `${h}:${mi}:${s}.${ms}`,
      level,
      modules: prefix.modules,
      flow: prefix.flow,
      appId: prefix.appId,
      build: prefix.build,
      service: prefix.method && !prefix.url ? prefix.method : undefined,
      apps: appsOf(masked.text, prefix.appId),
      message: maskedMessage.text,
      raw: masked.text,
      batch,
    }
    const entry: LogEntry = { ...base, ...classify(base) }
    if (entry.kind === 'http') entry.http = parseHttp(maskedMessage.text, prefix.method, prefix.url)
    entries.push(entry)
  })

  return { entries, batches: batch, maskedCount, continuationLines, timezone }
}

/** The fields of one entry as an object, for the JSON tree in the viewer. */
export function entryFields(e: LogEntry): Record<string, unknown> {
  const out: Record<string, unknown> = { time: e.clock, level: e.level }
  if (e.modules.length) out.module = e.modules.join(' › ')
  if (e.flow) out.flow = e.flow
  if (e.appId) out.appId = e.appId
  if (e.build) out.build = e.build
  if (e.service) out.service = e.service
  out.kind = e.kind
  if (e.http) {
    out.method = e.http.method
    out.url = e.http.url
    out.body = e.http.body
    out.header = e.http.header
    out.exception = e.http.exception
    return out
  }
  const payload = extractPayload(e.message)
  const brace = e.message.indexOf('{')
  out.message = brace > 0 && payload !== undefined ? e.message.slice(0, brace).trim() : e.message
  if (payload !== undefined) out.payload = payload
  return out
}
