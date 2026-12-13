/**
 * Shared logic for the local proxy that reads mini app feedback through the official MoMo Webadmin CLI
 * (`webadmin`, docs: https://adminapp.momocdn.net/cli).
 *
 * Why a CLI: the Webadmin API needs a request signature that only its own clients make. The CLI is
 * one of them: it signs requests and logs in with Keycloak SSO as the person running it. So this
 * proxy only works on that person's machine (Vite dev/preview server), never on the hosted site.
 *
 * Safety rules:
 * - local requests only (Host is localhost, plus a custom header so other sites cannot call it);
 * - every argument is validated and passed as `--flag=value` to execFile (no shell);
 * - personal fields (agent_id, request_id, session_key_v2) are dropped before anything reaches the browser;
 * - logs are fetched only over https from *.momocdn.net, at most MAX_LOG_BYTES; nothing is logged or stored.
 *
 * Pure module: no Node imports, so it is testable and the browser can share the types.
 */

export const WEBADMIN_PROXY_PATH = '/webadmin-proxy'
/** Sent by the App Hub page; a cross-site page cannot add it without a CORS preflight, which this proxy never allows. */
export const PROXY_HEADER = 'x-app-hub-webadmin'
export const ENVS = ['uat', 'staging', 'production'] as const
export type WebadminEnv = typeof ENVS[number]
export const ENV_LABEL: Record<WebadminEnv, string> = { uat: 'UAT', staging: 'Staging', production: 'Production' }

export const MAX_RANGE_MS = 31 * 24 * 60 * 60 * 1000
export const MAX_PAGE_SIZE = 100
/** Same cap as a dropped file (FeedbackLogContext.MAX_LOG_BYTES): the whole log is parsed in the browser. */
export const MAX_LOG_BYTES = 30 * 1024 * 1024
export const LOG_HOST_SUFFIX = '.momocdn.net'

export type HeaderBag = Record<string, string | string[] | undefined>

export interface ProxyError { status: number, error: string, message: string }
type Result<T> = ({ ok: true } & T) | ({ ok: false } & ProxyError)

const fail = (status: number, error: string, message: string): { ok: false } & ProxyError => ({ ok: false, status, error, message })

export function headerValue(headers: HeaderBag, name: string): string {
  const key = Object.keys(headers).find(k => k.toLowerCase() === name.toLowerCase())
  const value = key ? headers[key] : undefined
  return (Array.isArray(value) ? value[0] : value) ?? ''
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

export function isLocalHost(hostHeader: string): boolean {
  const host = hostHeader.trim().toLowerCase().replace(/:\d+$/, '')
  return LOCAL_HOSTS.has(host) || host.endsWith('.localhost')
}

/** Host must be local (blocks DNS rebinding), the App Hub header must be there, and an Origin, if any, must be local too. */
export function checkLocalRequest(method: string, headers: HeaderBag): ProxyError | null {
  if (method !== 'GET') return { status: 405, error: 'method_not_allowed', message: 'Chỉ nhận GET.' }
  if (!isLocalHost(headerValue(headers, 'host'))) return { status: 403, error: 'not_local', message: 'Proxy Webadmin chỉ chạy trên máy của bạn (localhost).' }
  if (headerValue(headers, PROXY_HEADER) !== '1') return { status: 403, error: 'missing_header', message: 'Thiếu header của App Hub.' }
  const origin = headerValue(headers, 'origin')
  if (origin) {
    let host = ''
    try { host = new URL(origin).host } catch { /* invalid origin */ }
    if (!host || !isLocalHost(host)) return { status: 403, error: 'origin_not_allowed', message: 'Chỉ trang App Hub chạy trên máy này được gọi.' }
  }
  return null
}

export function parseEnv(value: string | null): WebadminEnv | null {
  const v = (value ?? '').trim().toLowerCase()
  return (ENVS as readonly string[]).includes(v) ? v as WebadminEnv : null
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/
const SOURCE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/
const INT_RE = /^\d{1,15}$/

/** Removes control characters and trims; the CLI gets it as one argv entry, never through a shell. */
export const cleanSearch = (value: string): string => value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 100)

export interface ListQuery { env: WebadminEnv, args: string[] }

/** Validates /feedback?env&from&to&page&limit&appId&featureCode&source&search and builds the CLI arguments. */
export function parseListQuery(params: URLSearchParams): Result<ListQuery> {
  const env = parseEnv(params.get('env'))
  if (!env) return fail(400, 'env_invalid', 'Môi trường phải là uat, staging hoặc production.')
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  if (!INT_RE.test(from) || !INT_RE.test(to)) return fail(400, 'range_invalid', 'Thiếu thời gian bắt đầu hoặc kết thúc (epoch ms).')
  const span = Number(to) - Number(from)
  if (span <= 0) return fail(400, 'range_invalid', 'Thời gian kết thúc phải sau thời gian bắt đầu.')
  if (span > MAX_RANGE_MS) return fail(400, 'range_too_long', 'Chọn tối đa 31 ngày một lần.')

  const page = params.get('page') ?? '1'
  const limit = params.get('limit') ?? '50'
  if (!/^\d{1,4}$/.test(page) || Number(page) < 1) return fail(400, 'page_invalid', 'Số trang không hợp lệ.')
  if (!/^\d{1,3}$/.test(limit) || Number(limit) < 1 || Number(limit) > MAX_PAGE_SIZE) return fail(400, 'limit_invalid', `Mỗi trang 1–${MAX_PAGE_SIZE} dòng.`)

  const args = ['feedback', 'list', `--startDate=${from}`, `--endDate=${to}`, `--page=${Number(page)}`, `--limit=${Number(limit)}`, '--format=json']
  for (const [key, flag] of [['appId', 'appId'], ['featureCode', 'featureCode']] as const) {
    const v = (params.get(key) ?? '').trim()
    if (!v) continue
    if (!ID_RE.test(v)) return fail(400, `${key}_invalid`, `${key} chỉ gồm chữ, số, dấu chấm, gạch dưới, gạch ngang.`)
    args.push(`--${flag}=${v}`)
  }
  const source = (params.get('source') ?? '').trim()
  if (source) {
    if (!SOURCE_RE.test(source)) return fail(400, 'source_invalid', 'Nguồn không hợp lệ.')
    args.push(`--source=${source}`)
  }
  const search = cleanSearch(params.get('search') ?? '')
  if (search) args.push(`--search=${search}`)
  return { ok: true, env, args }
}

export interface LogQuery { env: WebadminEnv, autoId: string, args: string[] }

export function parseLogQuery(params: URLSearchParams): Result<LogQuery> {
  const env = parseEnv(params.get('env'))
  if (!env) return fail(400, 'env_invalid', 'Môi trường phải là uat, staging hoặc production.')
  const autoId = (params.get('autoId') ?? '').trim()
  if (!INT_RE.test(autoId)) return fail(400, 'autoId_invalid', 'autoId phải là số.')
  return { ok: true, env, autoId, args: ['feedback', 'get', `--autoId=${autoId}`, '--format=json'] }
}

/* ---------- Reading CLI output ---------- */

export const stripAnsi = (text: string): string => text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')

export type CliJson = { ok: true, json: unknown } | { ok: false, kind: 'auth' | 'error' | 'not_json', message: string }

const AUTH_RE = /authenticat|unauthori[sz]ed|\b401\b|not logged in|webadmin login|token.*(expired|invalid)/i

/**
 * The CLI prints "[NETWORK LOG] …" and spinner text before pretty-printed JSON, errors on stderr,
 * and exits 0 even on failure. The JSON root bracket sits alone on its line ("{", "[", "{}", "[]").
 */
export function extractCliJson(stdout: string, stderr: string): CliJson {
  const err = stripAnsi(stderr)
  const errorMarker = /(^|\n)\s*✖/.test(err)
  const lines = stripAnsi(stdout).split(/\r?\n/)
  const start = lines.findIndex(l => /^(\{|\[|\{\}|\[\])\s*$/.test(l))
  const errText = err.split('\n').map(l => l.trim()).filter(l => l && !/^[-⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]\s/.test(l)).join(' ').slice(0, 300)

  if (errorMarker || start === -1) {
    const message = errText || 'Lệnh webadmin không trả dữ liệu.'
    return { ok: false, kind: AUTH_RE.test(message) ? 'auth' : start === -1 && !errorMarker ? 'not_json' : 'error', message }
  }
  try {
    const json = JSON.parse(lines.slice(start).join('\n')) as unknown
    if (json && typeof json === 'object' && !Array.isArray(json) && (json as { status?: unknown }).status === false) {
      const message = String((json as { message?: unknown }).message ?? 'API trả status=false.')
      return { ok: false, kind: AUTH_RE.test(message) ? 'auth' : 'error', message }
    }
    return { ok: true, json }
  } catch {
    return { ok: false, kind: 'not_json', message: 'Kết quả của lệnh webadmin không phải JSON.' }
  }
}

/* ---------- `webadmin status` ---------- */

export interface CliStatus {
  installed: boolean
  loggedIn: boolean
  /** Token expired: the next data call usually refreshes it, else run `webadmin login`. */
  expired: boolean
  /** Part before @ of the signed-in account. */
  user: string
  env: WebadminEnv | null
}

export function parseStatus(text: string): CliStatus {
  const lines = stripAnsi(text).split(/\r?\n/).map(l => l.replace(/[│╭╮╰╯─]/g, '').trim()).filter(Boolean)
  const field = (name: string) => lines.find(l => l.toLowerCase().startsWith(`${name.toLowerCase()}:`))?.slice(name.length + 1).trim() ?? ''
  const auth = field('Auth')
  const user = field('User')
  return {
    installed: true,
    loggedIn: /authenticated/i.test(auth) && !/not/i.test(auth),
    expired: /expired/i.test(auth),
    user: user.split('@')[0] ?? '',
    env: parseEnv(field('Environment')),
  }
}

/* ---------- Trimming what reaches the browser ---------- */

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

export interface FeedbackRow {
  autoId: string
  /** ISO time the phone sent it (client_timestamp). */
  time: string
  miniAppId: string
  miniAppVersion: string
  featureCode: string
  deviceOs: string
  source: string
  appCode: string
  text: string
}

/** List rows without agent_id / request_id. */
export function projectRow(row: unknown): FeedbackRow {
  const r = (row ?? {}) as Record<string, unknown>
  return {
    autoId: str(r.auto_gen_id),
    time: str(r.client_timestamp),
    miniAppId: str(r.mini_app_id),
    miniAppVersion: str(r.mini_app_version),
    featureCode: str(r.feature_code),
    deviceOs: str(r.device_os),
    source: str(r.source),
    appCode: str(r.app_code),
    text: str(r.issue_desc),
  }
}

export interface FeedbackList { total: number, page: number, pageSize: number, rows: FeedbackRow[] }

export function projectList(json: unknown): FeedbackList {
  const j = (json ?? {}) as { data?: unknown, pagination?: { total?: unknown, page?: unknown, pageSize?: unknown } }
  const rows = Array.isArray(j.data) ? j.data.map(projectRow) : []
  const p = j.pagination ?? {}
  return { total: Number(p.total) || rows.length, page: Number(p.page) || 1, pageSize: Number(p.pageSize) || rows.length, rows }
}

export interface FeedbackDetail {
  autoId: string
  time: string
  miniAppId: string
  featureCode: string
  screenId: string
  label: string
  text: string
  deviceOs: string
  device: string
  appCode: string
  source: string
  errorCode: string
  errorMessage: string
  logCount: number
}

/** Detail without agent_id, request_id, session_key_v2, image URLs or stack. */
export function projectDetail(json: unknown): FeedbackDetail {
  const d = ((json ?? {}) as { data?: unknown }).data as Record<string, unknown> ?? {}
  return {
    autoId: str(d.auto_gen_id),
    time: str(d.client_timestamp),
    miniAppId: str(d.mini_app_id),
    featureCode: str(d.feature_code),
    screenId: str(d.screen_id),
    label: str(d.issue_suggest_label),
    text: str(d.issue_desc),
    deviceOs: str(d.device_os),
    device: str(d.device),
    appCode: str(d.app_code),
    source: str(d.source),
    errorCode: str(d.error_code),
    errorMessage: str(d.error_message).slice(0, 500),
    logCount: Array.isArray(d.log_urls) ? d.log_urls.length : 0,
  }
}

/** First log URL that is https on a momocdn.net host, or null. */
export function pickLogUrl(json: unknown): string | null {
  const d = ((json ?? {}) as { data?: { log_urls?: unknown } }).data ?? {}
  const urls = Array.isArray(d.log_urls) ? d.log_urls : []
  for (const u of urls) {
    try {
      const url = new URL(String(u))
      if (url.protocol === 'https:' && url.hostname.endsWith(LOG_HOST_SUFFIX) && !url.username && !url.password) return url.toString()
    } catch { /* skip */ }
  }
  return null
}

/** The file name in the log URL (the same name a download from the feedback tool gets), safe for display. */
export function logFileName(autoId: string, url: string): string {
  let base = ''
  try { base = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '') } catch { /* ignore */ }
  const safe = base.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120)
  return safe || `${autoId}_log.yml`
}
