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

/**
 * Is this page allowed to call? On yarn dev: no Origin, or one on this machine.
 * App Hub Helper passes its own list instead: then the Origin must be one of them, letter for letter.
 */
export function originAllowed(origin: string, pages?: ReadonlySet<string>): boolean {
  if (pages) return pages.has(origin)
  if (!origin) return true
  try { return isLocalHost(new URL(origin).host) } catch { return false }
}

/** Host must be local (blocks DNS rebinding), the App Hub header must be there, and the page must be allowed (originAllowed). */
export function checkLocalRequest(method: string, headers: HeaderBag, pages?: ReadonlySet<string>): ProxyError | null {
  if (method !== 'GET') return { status: 405, error: 'method_not_allowed', message: 'Chỉ nhận GET.' }
  if (!isLocalHost(headerValue(headers, 'host'))) return { status: 403, error: 'not_local', message: 'Proxy Webadmin chỉ chạy trên máy của bạn (localhost).' }
  if (headerValue(headers, PROXY_HEADER) !== '1') return { status: 403, error: 'missing_header', message: 'Thiếu header của App Hub.' }
  if (!originAllowed(headerValue(headers, 'origin'), pages)) return { status: 403, error: 'origin_not_allowed', message: 'Chỉ trang App Hub chạy trên máy này được gọi.' }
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

export interface RangeQuery { env: WebadminEnv, from: number, to: number }

/** env + [from, to) in epoch ms, at most MAX_RANGE_MS long. */
export function parseRange(params: URLSearchParams): Result<RangeQuery> {
  const env = parseEnv(params.get('env'))
  if (!env) return fail(400, 'env_invalid', 'Môi trường phải là uat, staging hoặc production.')
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  if (!INT_RE.test(from) || !INT_RE.test(to)) return fail(400, 'range_invalid', 'Thiếu thời gian bắt đầu hoặc kết thúc (epoch ms).')
  const span = Number(to) - Number(from)
  if (span <= 0) return fail(400, 'range_invalid', 'Thời gian kết thúc phải sau thời gian bắt đầu.')
  if (span > MAX_RANGE_MS) return fail(400, 'range_too_long', 'Chọn tối đa 31 ngày một lần.')
  return { ok: true, env, from: Number(from), to: Number(to) }
}

/** The home page counts up to STATS_PAGE_SIZE × STATS_MAX_PAGES rows; the Webadmin CLI allows 1000 a page. */
export const STATS_PAGE_SIZE = 1000
export const STATS_MAX_PAGES = 10

/** CLI arguments for one page of rows to count (no filters: the home counts everything in the range). */
export const statsArgs = (from: number, to: number, page: number, limit = STATS_PAGE_SIZE): string[] =>
  ['feedback', 'list', `--startDate=${from}`, `--endDate=${to}`, `--page=${page}`, `--limit=${limit}`, '--format=json']

export interface ListQuery {
  env: WebadminEnv
  /** The CLI call for one page */
  args: string[]
  page: number
  limit: number
  /** Only these cell teams' mini apps (empty = all); the proxy then reads every matching row and pages them itself */
  teams: string[]
  from: number
  to: number
  /** The filters without page and limit, for reading every matching row */
  filterArgs: string[]
  /** Written by a person / sent by the app: the CLI cannot filter this, so the proxy does */
  kind: 'user' | 'auto' | null
  /** Only these mini apps (keys without vn.momo.; empty = all); filtered by the proxy too */
  apps: string[]
}

/** Validates /feedback?env&from&to&page&limit&appId&featureCode&source&search and builds the CLI arguments. */
export function parseListQuery(params: URLSearchParams): Result<ListQuery> {
  const range = parseRange(params)
  if (!range.ok) return range
  const { env, from, to } = range

  const page = params.get('page') ?? '1'
  const limit = params.get('limit') ?? '50'
  if (!/^\d{1,4}$/.test(page) || Number(page) < 1) return fail(400, 'page_invalid', 'Số trang không hợp lệ.')
  if (!/^\d{1,3}$/.test(limit) || Number(limit) < 1 || Number(limit) > MAX_PAGE_SIZE) return fail(400, 'limit_invalid', `Mỗi trang 1–${MAX_PAGE_SIZE} dòng.`)

  const filterArgs: string[] = []
  for (const [key, flag] of [['appId', 'appId'], ['featureCode', 'featureCode']] as const) {
    const v = (params.get(key) ?? '').trim()
    if (!v) continue
    if (!ID_RE.test(v)) return fail(400, `${key}_invalid`, `${key} chỉ gồm chữ, số, dấu chấm, gạch dưới, gạch ngang.`)
    filterArgs.push(`--${flag}=${v}`)
  }
  const source = (params.get('source') ?? '').trim()
  if (source) {
    if (!SOURCE_RE.test(source)) return fail(400, 'source_invalid', 'Nguồn không hợp lệ.')
    filterArgs.push(`--source=${source}`)
  }
  const search = cleanSearch(params.get('search') ?? '')
  if (search) filterArgs.push(`--search=${search}`)
  const teams = parseTeamList(params.get('teams'))
  if (!teams) return fail(400, 'team_invalid', 'Cell team không hợp lệ.')
  const kindParam = (params.get('kind') ?? '').trim()
  if (kindParam && kindParam !== 'user' && kindParam !== 'auto') return fail(400, 'kind_invalid', 'Loại phải là user hoặc auto.')
  const kind = (kindParam || null) as ListQuery['kind']
  const apps = parseAppKeys(params.get('apps'))
  if (!apps) return fail(400, 'apps_invalid', `Mini app không hợp lệ (tối đa ${SCAN_MAX_APPS} app).`)
  const args = [...statsArgs(from, to, Number(page), Number(limit)), ...filterArgs]
  return { ok: true, env, args, page: Number(page), limit: Number(limit), teams, from, to, filterArgs, kind, apps }
}

export interface LogQuery { env: WebadminEnv, autoId: string, args: string[] }

/* ---------- Quét log: feedback of chosen mini apps ---------- */

/** At most this many logs per mini app in one scan (newest first) */
export const SCAN_MAX_LOGS_PER_APP = 300
export const SCAN_MAX_APPS = 200
const APP_ID_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/

export interface ScanListQuery extends RangeQuery { apps: string[] }

/** apps=travel,vn.momo.experiences → unique keys without the vn.momo. prefix, lower case */
export function parseScanList(params: URLSearchParams): Result<ScanListQuery> {
  const range = parseRange(params)
  if (!range.ok) return range
  const apps = parseAppKeys(params.get('apps'))
  if (!apps) return fail(400, 'apps_invalid', `Mini app không hợp lệ (tối đa ${SCAN_MAX_APPS} app).`)
  if (!apps.length) return fail(400, 'apps_missing', 'Chọn ít nhất một mini app.')
  return { ...range, apps }
}

/** "travel,vn.momo.Experiences" → unique keys without vn.momo., lower case; [] when empty; null when invalid or too many */
export function parseAppKeys(value: string | null): string[] | null {
  const raw = (value ?? '').split(',').map(a => a.trim().toLowerCase()).filter(Boolean)
  if (raw.length > SCAN_MAX_APPS || raw.some(a => !APP_ID_RE.test(a))) return null
  return [...new Set(raw.map(a => a.replace(/^vn\.momo\./, '')))].filter(Boolean)
}

/** Feedback stores mini_app_id as "vn.momo.travel" or "travel": ask for both spellings. */
export const scanAppIds = (key: string): string[] => [`vn.momo.${key}`, key]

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

/* ---------- Cell teams: the user's teams and the mini apps each one owns ---------- */

export interface CellTeam {
  key: string
  name: string
  role: string
  /** https image on img.mservice.com.vn, or '' */
  icon: string
  /** The CLI's current team */
  active: boolean
}

const TEAM_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/
/** Sees every app of the platform, so it adds nothing to "Tất cả" (all) */
export const ALL_APPS_TEAM = 'momo_superapp'

export const parseTeamKey = (value: string | null): string | null => {
  const v = (value ?? '').trim()
  return TEAM_KEY_RE.test(v) ? v : null
}

/** "a,b" → ['a', 'b'] (sorted, no repeats); '' → [] (every mini app); null when a key is invalid */
export function parseTeamList(value: string | null): string[] | null {
  const parts = (value ?? '').split(',').map(v => v.trim()).filter(Boolean)
  if (parts.length > 20) return null
  const keys = parts.map(parseTeamKey)
  if (keys.some(k => k === null)) return null
  return [...new Set(keys as string[])].sort()
}

const ICON_HOST = 'img.mservice.com.vn'

/** Only an https picture on MoMo's image CDN; anything else shows no icon */
export function safeIcon(value: unknown): string {
  if (typeof value !== 'string') return ''
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname === ICON_HOST && !url.username && !url.password ? url.href : ''
  } catch { return '' }
}

/**
 * The teams the CLI saved at login (`availableTeams` in ~/.webadmin/config.json, the same list as
 * Webadmin's /user/v3), with their icons. Only key, name, role and icon are kept; nothing else in
 * that file is read out.
 */
export function projectConfigTeams(config: unknown): CellTeam[] {
  const c = (config ?? {}) as { availableTeams?: unknown, cellTeam?: unknown }
  if (!Array.isArray(c.availableTeams)) return []
  const active = typeof c.cellTeam === 'string' ? c.cellTeam : ''
  const teams: CellTeam[] = []
  for (const raw of c.availableTeams) {
    const t = (raw ?? {}) as Record<string, unknown>
    const key = parseTeamKey(typeof t.key === 'string' ? t.key : null)
    if (!key) continue
    const name = typeof t.name === 'string' && t.name.trim() ? t.name.replace(/\s+/g, ' ').trim() : key
    teams.push({ key, name, role: typeof t.role === 'string' ? t.role : '', icon: safeIcon(t.icon), active: key === active })
  }
  return teams
}

/** Reads the table printed by `webadmin team` (the CLI has no JSON for it). */
export function parseTeams(text: string): CellTeam[] {
  const teams: CellTeam[] = []
  for (const line of stripAnsi(text).split(/\r?\n/)) {
    if (!line.includes('│')) continue
    const cells = line.split('│').slice(1, -1).map(c => c.trim())
    if (cells.length < 4) continue
    const [status, key, name, role] = cells
    if (!TEAM_KEY_RE.test(key)) continue
    teams.push({ key, name: name.replace(/\s+/g, ' '), role, icon: '', active: /active/i.test(status) })
  }
  return teams
}

/** Same mini app whether the feedback says "promotionhub" or "vn.momo.promotionhub" */
export const appKey = (appId: string): string => appId.trim().toLowerCase().replace(/^vn\.momo\./, '')

/** appIds of a team, from `webadmin apps list`. Everything else (including its upload and git tokens) is dropped here. */
export function projectTeamApps(json: unknown): string[] {
  const data = (json as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) return []
  return data.map(app => str((app as Record<string, unknown> | null)?.appId)).filter(Boolean)
}

export const teamAppsArgs = (team: string): string[] => ['apps', 'list', `--cellTeam=${team}`, '--format=json']

/** A mini app for the Quét log picker: never the upload or git tokens the CLI also returns */
export interface AppEntry { key: string, appId: string, name: string, team: string, icon: string }

const APP_ICON_HOSTS = new Set(['static.momocdn.net', 'img.mservice.com.vn', 'cdn.mservice.com.vn', 'img.mservice.io'])

/** https icon on one of MoMo's image hosts, or '' */
export function safeAppIcon(value: unknown): string {
  try {
    const url = new URL(String(value))
    return url.protocol === 'https:' && APP_ICON_HOSTS.has(url.hostname) && !url.username && !url.password ? url.toString() : ''
  } catch { return '' }
}

/** Every app of `apps list --cellTeam momo_superapp`, reduced to id, name, team and icon */
export function projectAllApps(json: unknown): AppEntry[] {
  const data = (json as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) return []
  const seen = new Set<string>()
  const apps: AppEntry[] = []
  for (const raw of data) {
    const a = (raw ?? {}) as Record<string, unknown>
    const appId = str(a.appId).trim()
    const key = appKey(appId)
    if (!appId || !APP_ID_RE.test(key) || seen.has(key)) continue
    seen.add(key)
    const team = str(a.cellTeam).trim().toLowerCase()
    apps.push({ key, appId, name: str(a.appName).replace(/\s+/g, ' ').trim().slice(0, 80), team: parseTeamKey(team) ? team : '', icon: safeAppIcon(a.icon) })
  }
  return apps.sort((x, y) => x.key.localeCompare(y.key))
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
  /** Screenshots the user attached: https links on momocdn.net only */
  images: string[]
}

/** Only https links on MoMo's CDN (momocdn.net), with no user:password part; anything else is dropped. */
export function safeCdnUrl(value: unknown): string | null {
  try {
    const url = new URL(String(value))
    return url.protocol === 'https:' && url.hostname.endsWith(LOG_HOST_SUFFIX) && !url.username && !url.password ? url.toString() : null
  } catch { return null }
}
const MAX_IMAGES = 6

/** Detail without agent_id, request_id, session_key_v2 or stack; images only from momocdn.net. */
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
    images: (Array.isArray(d.image_urls) ? d.image_urls : []).map(safeCdnUrl).filter((u): u is string => !!u).slice(0, MAX_IMAGES),
  }
}

/** First log URL that is https on a momocdn.net host, or null. */
export function pickLogUrl(json: unknown): string | null {
  const d = ((json ?? {}) as { data?: { log_urls?: unknown } }).data ?? {}
  const urls = Array.isArray(d.log_urls) ? d.log_urls : []
  for (const u of urls) {
    const safe = safeCdnUrl(u)
    if (safe) return safe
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
