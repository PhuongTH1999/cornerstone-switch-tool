// Rules for the local AI proxy (/ai-proxy): who may call it, what a key looks like, what the tools accept.
// Pure functions, shared by the Vite middleware (server/aiProxy.ts) and the tests.
import { headerValue, isLocalHost, type HeaderBag, type ProxyError, type WebadminEnv } from '../webadmin/feedbackProxy'
import { MAX_RANGE_DAYS, rangeBounds, rangeProblem, type RangeChoice } from '../webadmin/client'

export const AI_PROXY_PATH = '/ai-proxy'
/** Sent by App Hub's own pages; a plain link or form from another site cannot add it. */
export const AI_HEADER = 'x-app-hub-ai'

/** The model the chat uses (the user named none; the Opus line is the default). */
export const AI_MODEL = 'claude-opus-5-5'
/** USD per million tokens for AI_MODEL: input, output, cache write (5 min), cache read. */
export const AI_PRICE = { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 }

/** Where people create a personal API key (opened in a new tab; App Hub never sees the login). */
export const CONSOLE_KEYS_URL = 'https://platform.claude.com/settings/keys'

export type AiProvider = 'claude' | 'gemini' | 'minimax'
export const AI_PROVIDERS: AiProvider[] = ['claude', 'gemini', 'minimax']
export const isAiProvider = (v: unknown): v is AiProvider => v === 'claude' || v === 'gemini' || v === 'minimax'

export interface ProviderInfo {
  name: string
  logo: string
  keysUrl: string
  keysSite: string
  placeholder: string
  usageUrl: string
  usageLabel: string
  /** How to get a key, in the connect dialog. */
  keyHelp: string
  /** The warning or cost note in the connect dialog. */
  dialogNote: string
  dialogNoteWarn: boolean
  /** Under today's usage on the connected card. */
  cardNote: string
  /** true: the page shows an estimated cost; false: tokens used (no reliable price). */
  showsCost: boolean
}

export const PROVIDER_INFO: Record<AiProvider, ProviderInfo> = {
  claude: {
    name: 'Claude', logo: 'C', keysUrl: CONSOLE_KEYS_URL, keysSite: 'Claude Console', placeholder: 'sk-ant-api03-…',
    usageUrl: 'https://platform.claude.com/settings/limits', usageLabel: 'Đặt giới hạn chi tiêu',
    keyHelp: 'Đăng nhập tài khoản của bạn → Create key (đặt tên "App Hub") → Copy key. Key chỉ hiện một lần.',
    dialogNote: 'Gói Claude Pro/Max không có sẵn tiền gọi API: key tính phí theo token, vào tài khoản Console của bạn hoặc của công ty.', dialogNoteWarn: false,
    cardNote: 'Chi phí là ước tính trên máy. Hoá đơn thật xem ở Claude Console.', showsCost: true,
  },
  gemini: {
    name: 'Gemini', logo: '✦', keysUrl: 'https://aistudio.google.com/apikey', keysSite: 'Google AI Studio', placeholder: 'AQ.… hoặc AIza…',
    usageUrl: 'https://aistudio.google.com/', usageLabel: 'Xem hạn mức',
    keyHelp: 'Đăng nhập Google → Create API key (hoặc chọn key có sẵn) → bấm biểu tượng chép.',
    dialogNote: 'Key ở Free tier: Google có thể dùng câu hỏi và dữ liệu App Hub gửi lên để cải thiện sản phẩm, và người của Google có thể đọc. Nên giữ tắt "Cho AI đọc nội dung người dùng viết", hoặc dùng key của project đã gắn billing.', dialogNoteWarn: true,
    cardNote: 'Key miễn phí: Google có thể dùng dữ liệu gửi lên để cải thiện sản phẩm. Gắn billing cho project để tắt việc này.', showsCost: false,
  },
  minimax: {
    name: 'MiniMax', logo: 'M', keysUrl: 'https://platform.minimax.io/', keysSite: 'MiniMax Platform', placeholder: 'Dán API key MiniMax',
    usageUrl: 'https://platform.minimax.io/', usageLabel: 'Xem số dư',
    keyHelp: 'Đăng nhập MiniMax Platform → mục API Keys → tạo key mới → chép key.',
    dialogNote: 'MiniMax tính phí theo token, vào số dư tài khoản MiniMax của bạn. Dữ liệu đi qua server của MiniMax (công ty Trung Quốc): nên giữ tắt "Cho AI đọc nội dung người dùng viết".', dialogNoteWarn: true,
    cardNote: 'Tính phí theo token vào tài khoản MiniMax. Số dư thật xem trên MiniMax Platform.', showsCost: false,
  },
}

/** MiniMax speaks the Claude Messages API at this address (their recommended way). */
export const MINIMAX_BASE_URL = 'https://api.minimax.io/anthropic'
/** MiniMax's model list (OpenAI-style), used to pick the newest model. */
export const MINIMAX_MODELS_URL = 'https://api.minimax.io/v1/models'
/** Used when the model list is not available. */
export const MINIMAX_FALLBACK_MODEL = 'MiniMax-M2.7'

/** Newest plain MiniMax-M<version> from a model list (no preview/flash/other variants); else the fallback. */
export function pickMinimaxModel(ids: string[]): string {
  const version = (id: string) => { const m = /^MiniMax-M(\d+)(?:\.(\d+))?$/.exec(id); return m ? Number(m[1]) * 1000 + Number(m[2] ?? 0) : -1 }
  return ids.filter(id => version(id) >= 0).sort((a, b) => version(b) - version(a))[0] ?? MINIMAX_FALLBACK_MODEL
}

/** Used when the model list gives no better Flash model: Google's alias for its latest Flash. */
export const GEMINI_FALLBACK_MODEL = 'gemini-flash-latest'

/**
 * The Gemini model to chat with, from GET /v1beta/models: the latest-Flash alias when listed, else the newest
 * stable gemini-X.Y-flash that can generateContent (no lite, preview, image or audio variants).
 */
export function pickGeminiModel(models: Array<{ name?: string, supportedGenerationMethods?: string[] }>): string {
  const usable = models.filter(m => m.supportedGenerationMethods?.includes('generateContent')).map(m => (m.name ?? '').replace(/^models\//, ''))
  if (usable.includes(GEMINI_FALLBACK_MODEL)) return GEMINI_FALLBACK_MODEL
  const version = (id: string) => { const m = /^gemini-(\d+)(?:\.(\d+))?-flash$/.exec(id); return m ? Number(m[1]) * 1000 + Number(m[2] ?? 0) : -1 }
  const best = usable.filter(id => version(id) >= 0).sort((a, b) => version(b) - version(a))[0]
  return best ?? GEMINI_FALLBACK_MODEL
}

/** The one sentence that makes the AI set up the Webadmin CLI. */
export const SETUP_SENTENCE = 'Thiết lập Webadmin cho App Hub giúp tôi.'

export function checkAiRequest(method: string, headers: HeaderBag): ProxyError | null {
  if (!['GET', 'POST', 'DELETE'].includes(method)) return { status: 405, error: 'method_not_allowed', message: 'Phương thức không hỗ trợ.' }
  if (!isLocalHost(headerValue(headers, 'host'))) return { status: 403, error: 'not_local', message: 'Proxy AI chỉ chạy trên máy của bạn (localhost).' }
  if (headerValue(headers, AI_HEADER) !== '1') return { status: 403, error: 'missing_header', message: 'Thiếu header của App Hub.' }
  const origin = headerValue(headers, 'origin')
  if (origin) {
    let host = ''
    try { host = new URL(origin).host } catch { /* invalid origin */ }
    if (!host || !isLocalHost(host)) return { status: 403, error: 'origin_not_allowed', message: 'Chỉ trang App Hub chạy trên máy này được gọi.' }
  }
  return null
}

const KEY_RE = /^sk-ant-[A-Za-z0-9_-]{20,300}$/

/** A pasted Claude API key, trimmed; null when it does not look like one. Admin keys are refused: too much power for a chat. */
export function parseApiKey(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const key = value.trim()
  if (!KEY_RE.test(key) || key.startsWith('sk-ant-admin')) return null
  return key
}

const GEMINI_KEY_RE = /^[A-Za-z0-9._-]{30,200}$/

/** A pasted Google AI Studio key (usually AIza…), trimmed; null when it does not look like one. Google checks it next. */
export function parseGeminiKey(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const key = value.trim()
  return GEMINI_KEY_RE.test(key) ? key : null
}

const MINIMAX_KEY_RE = /^[A-Za-z0-9._-]{20,2000}$/

/** A pasted MiniMax key (long, JWT-like or sk-…); MiniMax checks it next. */
export function parseMinimaxKey(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const key = value.trim()
  return MINIMAX_KEY_RE.test(key) ? key : null
}

export const parseProviderKey = (provider: AiProvider, value: unknown): string | null =>
  provider === 'claude' ? parseApiKey(value) : provider === 'gemini' ? parseGeminiKey(value) : parseMinimaxKey(value)

/** The last 4 characters, the only part of the key ever shown. */
export const keyTail = (key: string): string => key.slice(-4)

export interface Usage { input_tokens?: number | null, output_tokens?: number | null, cache_creation_input_tokens?: number | null, cache_read_input_tokens?: number | null }

/** Estimated cost in USD of one response (client-side estimate; the Console shows the real bill). */
export function costUsd(u: Usage): number {
  const m = 1_000_000
  return ((u.input_tokens ?? 0) * AI_PRICE.input + (u.output_tokens ?? 0) * AI_PRICE.output
    + (u.cache_creation_input_tokens ?? 0) * AI_PRICE.cacheWrite + (u.cache_read_input_tokens ?? 0) * AI_PRICE.cacheRead) / m
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const ENVS: WebadminEnv[] = ['uat', 'staging', 'production']
const APP_KEY_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/
const TEAM_RE = /^[a-z0-9][a-z0-9_-]{0,59}$/

export interface ToolRange { env: WebadminEnv, from: number, to: number, label: string }

/** {range: today|yesterday|7d} or {from_day, to_day} (YYYY-MM-DD, at most 31 days) from a tool input. */
export function toolRange(input: Record<string, unknown>, today: string): ToolRange | string {
  const env = (input.env ?? 'production') as WebadminEnv
  if (!ENVS.includes(env)) return 'env phải là uat, staging hoặc production.'
  const fromDay = typeof input.from_day === 'string' ? input.from_day : ''
  const toDay = typeof input.to_day === 'string' ? input.to_day : ''
  let choice: RangeChoice
  if (fromDay || toDay) {
    if (!DAY_RE.test(fromDay) || !DAY_RE.test(toDay)) return 'from_day và to_day phải dạng YYYY-MM-DD.'
    choice = { preset: 'custom', fromDay, toDay }
  } else {
    const range = input.range ?? 'today'
    if (range !== 'today' && range !== 'yesterday' && range !== '7d') return 'range phải là today, yesterday hoặc 7d.'
    choice = { preset: range, fromDay: today, toDay: today }
  }
  const problem = rangeProblem(choice, today)
  if (problem) return `${problem} (tối đa ${MAX_RANGE_DAYS} ngày)`
  const { from, to } = rangeBounds(choice, today)
  const label = choice.preset === 'custom' ? `${fromDay} → ${toDay}` : { today: 'hôm nay', yesterday: 'hôm qua', '7d': '7 ngày qua' }[choice.preset]
  return { env, from, to, label }
}

/** A list of mini app keys (vn.momo. dropped, lower case); null when invalid. */
export function toolApps(value: unknown, max: number): string[] | null {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > max) return null
  const keys = value.map(v => (typeof v === 'string' ? v.trim().toLowerCase().replace(/^vn\.momo\./, '') : ''))
  return keys.every(k => APP_KEY_RE.test(k)) ? [...new Set(keys)] : null
}

/** A list of cell team keys; null when invalid. */
export function toolTeams(value: unknown): string[] | null {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > 20) return null
  return value.every(v => typeof v === 'string' && TEAM_RE.test(v)) ? [...new Set(value as string[])] : null
}

export const isAutoId = (value: unknown): value is string => typeof value === 'string' && /^\d{1,15}$/.test(value)

/** Actions that change something on this machine: the person must press Cho phép first. */
export const ACTION_TOOLS = new Set(['webadmin_login', 'install_webadmin_cli', 'webadmin_set_env'])

/** Shown in the Cho phép / Từ chối card. */
export function actionText(tool: string, input: Record<string, unknown>): { title: string, detail: string } {
  if (tool === 'webadmin_login') return { title: 'Chạy webadmin login?', detail: 'Trình duyệt sẽ mở trang đăng nhập SSO MoMo. Bạn tự đăng nhập ở đó; App Hub và AI không thấy mật khẩu.' }
  if (tool === 'install_webadmin_cli') return { title: 'Cài Webadmin CLI?', detail: 'Chạy npm i -g @momo-platform/webadmin-cli từ kho Nexus nội bộ của MoMo.' }
  if (tool === 'webadmin_set_env') return { title: `Đổi môi trường Webadmin sang ${String(input.env)}?`, detail: 'Đổi cho cả lệnh webadmin trong terminal của bạn.' }
  return { title: `Chạy ${tool}?`, detail: '' }
}

/** One event on the chat stream (server-sent events, one JSON object per event). */
/** Plain words for each tool, shown in the chat while it runs. */
export const TOOL_TITLE: Record<string, string> = {
  webadmin_status: 'Kiểm tra Webadmin trên máy',
  find_apps: 'Tìm mini app / team',
  feedback_stats: 'Đếm feedback',
  feedback_list: 'Lấy danh sách feedback',
  analyze_feedback: 'Đọc và phân tích log một feedback',
  scan_multi_ref: 'Quét log tìm màn gắn 2+ refID',
  install_webadmin_cli: 'Cài Webadmin CLI',
  webadmin_login: 'Đăng nhập Webadmin',
  webadmin_set_env: 'Đổi môi trường Webadmin',
}

const RANGE_WORDS: Record<string, string> = { today: 'hôm nay', yesterday: 'hôm qua', '7d': '7 ngày' }

/** A short reading of a tool's input: "7 ngày · app travel, bus · team promotion". */
export function toolBrief(input: Record<string, unknown>): string {
  const list = (v: unknown) => (Array.isArray(v) ? v.filter(x => typeof x === 'string').join(', ') : '')
  const bits: string[] = []
  if (typeof input.from_day === 'string' && typeof input.to_day === 'string') bits.push(`${input.from_day} → ${input.to_day}`)
  else if (typeof input.range === 'string') bits.push(RANGE_WORDS[input.range] ?? input.range)
  if (list(input.apps)) bits.push(`app ${list(input.apps)}`)
  if (list(input.teams)) bits.push(`team ${list(input.teams)}`)
  if (input.kind === 'user') bits.push('người dùng viết')
  if (input.kind === 'auto') bits.push('lỗi tự gửi')
  if (typeof input.search === 'string' && input.search) bits.push(`tìm "${input.search.slice(0, 40)}"`)
  if (typeof input.query === 'string' && input.query) bits.push(`"${input.query.slice(0, 40)}"`)
  if (typeof input.autoId === 'string') bits.push(`autoId ${input.autoId}`)
  if (typeof input.env === 'string' && input.env !== 'production') bits.push(input.env)
  return bits.join(' · ')
}

/** Debug: pretend Webadmin is not set up, to try the AI's setup steps. Nothing real is installed or changed. */
export type WebadminSim = 'missing' | 'logged_out' | 'expired'
export const WEBADMIN_SIMS: Array<{ id: WebadminSim, label: string }> = [
  { id: 'missing', label: 'Chưa cài CLI' },
  { id: 'logged_out', label: 'Chưa đăng nhập' },
  { id: 'expired', label: 'Phiên hết hạn' },
]
export const isWebadminSim = (v: unknown): v is WebadminSim => v === 'missing' || v === 'logged_out' || v === 'expired'

export interface SimState { installed: boolean, loggedIn: boolean, expired: boolean, env: WebadminEnv }
export const simStart = (mode: WebadminSim): SimState => ({ installed: mode !== 'missing', loggedIn: mode === 'expired', expired: mode === 'expired', env: 'production' })

/** HTTP statuses worth another try a little later: rate limit, server errors, overloaded; 0 = no answer at all. */
export const isPassingError = (status: number | null | undefined): boolean => status === 0 || status === 429 || status === 529 || (!!status && status >= 500 && status < 600)

/** Seconds to wait before the n-th automatic retry (n from 1). */
export const retryDelayMs = (n: number): number => [2000, 5000][n - 1] ?? 5000

export type ChatEvent =
  /** The pretend Webadmin state changed (debug mode only). */
  | { type: 'sim', state: SimState }
  | { type: 'text', text: string }
  /** A readable summary of the AI's reasoning, streamed in pieces. */
  | { type: 'thinking', text: string }
  /** What is happening now, for the line under the chat ("Đang chờ Gemini trả lời…"). */
  | { type: 'status', text: string }
  | { type: 'tool', id: string, name: string, label: string, title: string, brief: string }
  | { type: 'tool_progress', id: string, text: string }
  | { type: 'tool_done', id: string, ok: boolean, summary: string }
  | { type: 'permission', id: string, title: string, detail: string }
  | { type: 'permission_done', id: string, allowed: boolean }
  | { type: 'done', costUsd: number, todayUsd: number, todayTurns: number, todayTokens: number }
  /** retry: a passing problem (busy, rate limit, network): the page offers Thử lại. */
  | { type: 'error', message: string, retry?: boolean }
