// Browser side of the local Webadmin proxy (server/webadminProxy.ts).
import { PROXY_HEADER, WEBADMIN_PROXY_PATH, type CliStatus, type FeedbackDetail, type FeedbackList, type WebadminEnv } from './feedbackProxy'

export class WebadminError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}

async function get<T>(path: string, params?: Record<string, string>): Promise<T> {
  const query = params ? `?${new URLSearchParams(Object.entries(params).filter(([, v]) => v !== ''))}` : ''
  let res: Response
  try {
    res = await fetch(`${WEBADMIN_PROXY_PATH}${path}${query}`, { headers: { [PROXY_HEADER]: '1' }, cache: 'no-store' })
  } catch {
    throw new WebadminError('network', 'Không gọi được proxy Webadmin. App Hub có đang chạy trên máy bạn không?')
  }
  // On the hosted site the path falls through to index.html: that means "no proxy here".
  if (!(res.headers.get('content-type') ?? '').includes('application/json')) throw new WebadminError('unavailable', 'Bản web không có proxy Webadmin.')
  const body = await res.json() as { success?: boolean, error?: string, message?: string } & T
  if (!res.ok || body.success === false) throw new WebadminError(body.error ?? `http_${res.status}`, body.message ?? `Lỗi ${res.status}.`)
  return body
}

/** null = this App Hub has no proxy (hosted site). */
export async function fetchStatus(): Promise<CliStatus | null> {
  try {
    return await get<CliStatus>('/status')
  } catch (err) {
    if (err instanceof WebadminError && err.code === 'unavailable') return null
    throw err
  }
}

export interface ListParams {
  env: WebadminEnv
  from: number
  to: number
  page: number
  limit: number
  appId: string
  source: string
  search: string
}

export const fetchFeedback = (p: ListParams) => get<FeedbackList & { env: WebadminEnv }>('/feedback', {
  env: p.env, from: String(p.from), to: String(p.to), page: String(p.page), limit: String(p.limit), appId: p.appId.trim(), source: p.source, search: p.search.trim(),
})

export interface LogResult { env: WebadminEnv, detail: FeedbackDetail, fileName: string, size: number, text: string }

export const fetchLog = (env: WebadminEnv, autoId: string) => get<LogResult>('/log', { env, autoId })

/* ---------- Dates: the Webadmin console counts days in Vietnam time (UTC+7) ---------- */

const VN_OFFSET_MS = 7 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

/** "YYYY-MM-DD" of the Vietnam calendar day containing `ms`. */
export const vnDay = (ms: number): string => new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10)

/** Epoch ms of 00:00 Vietnam time on day "YYYY-MM-DD". */
export const vnMidnight = (day: string): number => Date.parse(`${day}T00:00:00+07:00`)

/** [from, to) covering whole Vietnam days `fromDay`..`toDay` inclusive; `to` is the next day's 00:00 (the server truncates to the minute). */
export function vnRange(fromDay: string, toDay: string): { from: number, to: number } {
  return { from: vnMidnight(fromDay), to: vnMidnight(toDay) + DAY_MS }
}

export const addDays = (day: string, n: number): string => vnDay(vnMidnight(day) + n * DAY_MS)

/** "HH:mm" (and "dd/MM" when not today) in Vietnam time. */
export function vnClock(iso: string, today: string): string {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return ''
  const local = new Date(ms + VN_OFFSET_MS).toISOString()
  const day = local.slice(0, 10)
  const hm = local.slice(11, 16)
  return day === today ? hm : `${day.slice(8, 10)}/${day.slice(5, 7)} ${hm}`
}
