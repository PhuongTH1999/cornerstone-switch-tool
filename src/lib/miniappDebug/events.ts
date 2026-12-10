import type { DebugEvent, DebugEventType, DebugSession } from './api'

// Event helpers shared by the Debug log page and its tests.

export const TYPE_LABEL: Record<DebugEventType, string> = {
  hello: 'Kết nối', nav: 'Điều hướng', bridge: 'Bridge', api: 'API', render: 'Cornerstone', track: 'Tracking', log: 'Log', error: 'Lỗi',
}
export const TYPES = Object.keys(TYPE_LABEL) as DebugEventType[]

export const ms = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 1 : 2).replace('.', ',')} s` : `${n} ms`)

export function isFailure(e: DebugEvent) {
  if (e.type === 'error') return true
  if (e.type === 'api') return e.status === 'network error' || Number(e.status) >= 400
  return e.status === 'error' || e.status === 'fatal'
}

export function resultText(e: DebugEvent) {
  const parts = [e.status && e.type !== 'track' && e.type !== 'log' ? e.status : '', e.duration_ms != null ? ms(e.duration_ms) : '']
  if (e.type === 'track') parts[0] = 'Đã gửi'
  if (e.type === 'log') parts[0] = e.status ?? ''
  return parts.filter(Boolean).join(' · ') || '—'
}

/** Read an exported session file: { session?, events: [...] }. */
export function readSessionFile(text: string): { session: DebugSession, events: DebugEvent[] } {
  let json: unknown
  try { json = JSON.parse(text) } catch { throw new Error('File không phải JSON.') }
  const obj = json as { session?: DebugSession, events?: unknown }
  const list = Array.isArray(json) ? json : obj?.events
  if (!Array.isArray(list)) throw new Error('Không thấy mảng "events" trong file.')
  const events = list.filter((e): e is DebugEvent => Boolean(e) && typeof e === 'object' && typeof (e as DebugEvent).at === 'string')
    .map((e, i) => ({ id: typeof e.id === 'number' ? e.id : i + 1, at: e.at, type: TYPES.includes(e.type) ? e.type : 'log', name: String(e.name ?? ''), status: e.status ?? null, duration_ms: e.duration_ms ?? null, data: e.data ?? null }))
  if (!events.length) throw new Error('File không có sự kiện nào.')
  const session = obj.session && typeof obj.session === 'object' ? obj.session : { code: 'FILE', label: null, client: null, event_count: events.length, created_at: events[0].at, expires_at: events[events.length - 1].at }
  return { session, events }
}

