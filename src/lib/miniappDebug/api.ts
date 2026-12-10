// Debug sessions API (be-platform hub-access, /api/hub/debug).
// Polling uses plain fetch, not apiClient: the shared client shows a loading bar and an error toast
// on every request, which would flicker every few seconds.
import API_BASE_URL from '../../config/api'
import { readToken } from '../hubApi'

export type DebugEventType = 'hello' | 'nav' | 'bridge' | 'api' | 'render' | 'track' | 'log' | 'error'

export interface DebugEvent {
  id: number
  /** ISO time on the device. */
  at: string
  type: DebugEventType
  name: string
  status: string | null
  duration_ms: number | null
  data: unknown
}

export interface DebugClientInfo {
  appId?: string
  appName?: string
  appVersion?: string
  env?: string
  platform?: string
  osVersion?: string | number
  device?: string
  momoVersion?: string
  [key: string]: unknown
}

export interface DebugSession {
  code: string
  label: string | null
  client: DebugClientInfo | null
  event_count: number
  created_at: string
  expires_at: string
}

export class DebugApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

const base = () => {
  const root = API_BASE_URL.startsWith('http') ? API_BASE_URL : `${window.location.origin}${API_BASE_URL}`
  return `${root}/hub/debug`
}

/** URL a mini app posts its events to. */
export const ingestUrl = (code: string) => `${base()}/ingest/${encodeURIComponent(code)}`

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = readToken()
  let response: Response
  try {
    response = await fetch(base() + path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers },
    })
  } catch {
    throw new DebugApiError(0, 'Không kết nối được máy chủ.')
  }
  if (response.status === 204) return undefined as T
  const body = await response.json().catch(() => null) as { error?: string } | null
  if (!response.ok) {
    const message = response.status === 404 && !body?.error?.toLowerCase().includes('phiên')
      ? 'Máy chủ chưa có API debug. Cần deploy be-platform (nhánh feat/miniapp-debug) và chạy migration 002.'
      : body?.error || `Yêu cầu thất bại (HTTP ${response.status}).`
    throw new DebugApiError(response.status, message)
  }
  return body as T
}

export const debugApi = {
  create: async (label?: string) => (await call<{ session: DebugSession }>('/sessions', { method: 'POST', body: JSON.stringify({ label }) })).session,
  list: async () => (await call<{ sessions: DebugSession[] }>('/sessions')).sessions,
  events: (code: string, after: number) =>
    call<{ session: DebugSession, events: DebugEvent[], more: boolean }>(`/sessions/${encodeURIComponent(code)}/events?after=${after}`),
  end: (code: string) => call<void>(`/sessions/${encodeURIComponent(code)}`, { method: 'DELETE' }),
}
