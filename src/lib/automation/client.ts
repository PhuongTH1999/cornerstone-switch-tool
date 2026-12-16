// HTTP client and types of the Automation API; automationApi.ts connects it to this app's server and session.
// Plain fetch, not apiClient: the run list is polled (the shared client would flicker its loading bar), and
// apiClient repeats a request that timed out, which would import the same file twice.

export type Platform = 'android' | 'ios'
export type RunStatus = 'running' | 'done' | 'stale'

export interface RunMeta {
  tool: 'momo-perf'
  toolVersion?: string
  device?: { id?: string, model?: string, os?: string }
  plat?: Platform
  app?: { id?: string, version?: string, build?: string }
  cases?: string[]
  repeat?: number
  branch?: string
  commit?: string
  label?: string
  startedAt?: string
}

export interface RunSummary {
  id: string
  source: 'cli' | 'upload' | 'runner'
  status: RunStatus
  pkgs: string[]
  plat: Platform | null
  device?: RunMeta['device'] | null
  app?: RunMeta['app'] | null
  cases: string[]
  label: string | null
  branch: string | null
  commit: string | null
  iterOk: number
  iterTotal: number
  createdBy: { name: string | null, email: string }
  startedAt: string | null
  finishedAt: string | null
  createdAt: string
  /** Only with `stats: 1` in the query, and only on finished runs. */
  stats?: MarkerStats[]
}

export interface Iteration { case: string, pkg: string, iter: number, ok: boolean, wallMs?: number | null, error?: string | null }
export interface MarkerStats { pkg: string, name: string, n: number, p50: number, p90: number, min: number, max: number, mean: number, cvPct: number }

export interface PerfEvent {
  seq?: number
  ev: 'begin' | 'end' | 'mark' | 'run'
  pkg: string
  name?: string | null
  /** Links an `end` to its `begin`; unique inside one app process (`run`). */
  id?: number | null
  run?: string | null
  /** Monotonic clock, nanoseconds. */
  t?: number | string | null
  ms?: number | null
  attrs?: Record<string, unknown> | null
}

export interface RunDetail { run: RunSummary, iterations: Iteration[], stats: MarkerStats[], events?: PerfEvent[] }
export interface RunQuery { pkg?: string, plat?: string, case?: string, limit?: number, before?: string, stats?: 1 }

export interface ApiToken {
  id: string
  name: string
  last4: string
  created_at: string
  expires_at: string | null
  last_used_at: string | null
  revoked_at: string | null
}
/** The only response that carries the full token. */
export interface CreatedToken { token: string, id: string, last4: string, expires_at: string | null }

/** The momo-perf package to install, as base64. */
export interface CliPackage { name: string, version: string, size: number, sha256: string, data: string }

export class AutomationApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

const TIMEOUT_MS = 15_000
/** For the two calls that carry a whole file. */
const FILE_TIMEOUT_MS = 60_000

function errorText(status: number, body: { error?: unknown, message?: unknown } | null): string {
  // These two come in English, from the server shared by every App Hub API
  if (status === 429) return 'Gửi quá nhiều yêu cầu. Vui lòng đợi một lát rồi thử lại.'
  if (status === 413 && body?.error === 'Request body too large') return 'File quá lớn so với giới hạn của máy chủ.'
  const detail = body?.error || body?.message
  if (typeof detail === 'string' && detail.length < 300) return detail
  if (status === 401) return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
  if (status === 403) return 'Bạn không có quyền thực hiện thao tác này.'
  if (status === 404) return 'Không tìm thấy, hoặc máy chủ chưa có API Automation.'
  if (status === 413) return 'File quá lớn so với giới hạn của máy chủ.'
  if (status >= 500) return 'Máy chủ đang gặp lỗi. Vui lòng thử lại sau.'
  return `Yêu cầu thất bại (HTTP ${status}).`
}

export function runQueryString(query: RunQuery): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') params.set(key, String(value))
  const text = params.toString()
  return text ? `?${text}` : ''
}

const CLI_BROKEN = 'File momo-perf tải về bị hỏng nên chưa được lưu. Hãy bấm tải lại. Nếu vẫn lỗi, báo người quản lý mảng Automation.'

/** The bytes to save as `name`, only when they match the sha256 sent with them. */
export async function cliFileBytes({ name, sha256, data }: CliPackage): Promise<Uint8Array<ArrayBuffer>> {
  // Browsers only offer crypto.subtle on https and localhost
  if (!globalThis.crypto?.subtle) throw new Error('Trình duyệt không kiểm tra được file tải về. Hãy mở App Hub bằng địa chỉ https.')
  // The name goes into a Terminal command, so only plain file names pass
  if (!/^\w[\w.+-]*\.tgz$/.test(name)) throw new Error(CLI_BROKEN)
  let bytes: Uint8Array<ArrayBuffer>
  try { bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0)) } catch { throw new Error(CLI_BROKEN) }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
  if (hex !== sha256.toLowerCase()) throw new Error(CLI_BROKEN)
  return bytes
}

export function createAutomationApi(base: () => string, sessionToken: () => string | null) {
  async function call<T>(path: string, init: RequestInit = {}, timeout = TIMEOUT_MS): Promise<T> {
    const token = sessionToken()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeout)
    try {
      const response = await fetch(base() + path, {
        ...init,
        signal: controller.signal,
        headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      })
      if (response.status === 204) return undefined as T
      const body = await response.json().catch(() => {
        if (controller.signal.aborted) throw new DOMException('timeout', 'AbortError')
        return null
      })
      if (!response.ok) throw new AutomationApiError(response.status, errorText(response.status, body))
      if (body === null) throw new AutomationApiError(response.status, 'Máy chủ trả về dữ liệu không đọc được.')
      return body as T
    } catch (error) {
      if (error instanceof AutomationApiError) throw error
      throw new AutomationApiError(0, controller.signal.aborted ? 'Máy chủ trả lời quá lâu. Vui lòng thử lại.' : 'Không kết nối được máy chủ.')
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    runs: (query: RunQuery = {}) => call<{ runs: RunSummary[], next?: string | null }>(`/runs${runQueryString(query)}`),
    run: (id: string, withEvents = false) => call<RunDetail>(`/runs/${encodeURIComponent(id)}${withEvents ? '?events=1' : ''}`),
    importRun: (jsonl: string, meta: RunMeta) =>
      call<{ id: string }>('/runs/import', { method: 'POST', body: JSON.stringify({ jsonl, meta }) }, FILE_TIMEOUT_MS),
    cli: () => call<CliPackage>('/cli', {}, FILE_TIMEOUT_MS).catch((error: AutomationApiError) => {
      if (error.status === 503 || error.status === 404) throw new AutomationApiError(error.status, 'Máy chủ chưa có file cài momo-perf. Hãy báo người quản lý mảng Automation.')
      throw error
    }),
    deleteRun: (id: string) => call<void>(`/runs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    tokens: async () => (await call<{ tokens: ApiToken[] }>('/tokens')).tokens,
    createToken: (name: string) => call<CreatedToken>('/tokens', { method: 'POST', body: JSON.stringify({ name }) }),
    revokeToken: (id: string) => call<void>(`/tokens/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  }
}
