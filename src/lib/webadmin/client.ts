// Browser side of the local Webadmin proxy (server/webadminProxy.ts): the one on yarn dev, or App Hub Helper.
import { PROXY_HEADER, WEBADMIN_PROXY_PATH, type AppEntry, type CellTeam, type CliStatus, type FeedbackDetail, type FeedbackList, type WebadminEnv } from './feedbackProxy'
import type { FeedbackStats } from './feedbackStats'
import type { ScanLogResult } from '../feedbackLog/refScan'
import { HelperLinkError, isLinkCode, proxyFetch } from '../helper/link'

export class WebadminError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}

async function get<T>(path: string, params?: Record<string, string>): Promise<T> {
  const query = params ? `?${new URLSearchParams(Object.entries(params).filter(([, v]) => v !== ''))}` : ''
  let res: Response
  try {
    res = await proxyFetch(`${WEBADMIN_PROXY_PATH}${path}${query}`, { headers: { [PROXY_HEADER]: '1' } })
  } catch (err) {
    if (err instanceof HelperLinkError) throw new WebadminError(err.code, err.message)
    throw new WebadminError('network', 'Không gọi được proxy Webadmin. App Hub có đang chạy trên máy bạn không?')
  }
  if (!(res.headers.get('content-type') ?? '').includes('application/json')) throw new WebadminError('bad_answer', 'Proxy Webadmin trên máy trả lời không đúng. Thử lại.')
  const body = await res.json() as { success?: boolean, error?: string, message?: string } & T
  if (!res.ok || body.success === false) throw new WebadminError(body.error ?? `http_${res.status}`, body.message ?? `Lỗi ${res.status}.`)
  return body
}

/** null = no way to the machine: a site without the proxy, and the helper is not connected (useHelper says why). */
export async function fetchStatus(): Promise<CliStatus | null> {
  try {
    return await get<CliStatus>('/status')
  } catch (err) {
    if (err instanceof WebadminError && isLinkCode(err.code)) return null
    throw err
  }
}

export interface ListParams {
  env: WebadminEnv
  from: number
  to: number
  page: number
  limit: number
  /** Mini app keys (appId without vn.momo.); empty = every app */
  apps: string[]
  source: string
  search: string
  /** Cell team keys: only those teams' mini apps (none = every mini app) */
  teams?: string[]
  /** 'user' = written by a person, 'auto' = sent by the app */
  kind?: string
}

export const fetchFeedback = (p: ListParams) => get<FeedbackList & { env: WebadminEnv, partial?: boolean }>('/feedback', {
  env: p.env, from: String(p.from), to: String(p.to), page: String(p.page), limit: String(p.limit), apps: p.apps.join(','), source: p.source, search: p.search.trim(), teams: (p.teams ?? []).join(','), kind: p.kind ?? '',
})

/** The user's cell teams (from `webadmin team`), without momo_superapp, which is every app */
export const fetchTeams = async () => (await get<{ teams: CellTeam[] }>('/teams')).teams

/** masked: how many values App Hub Helper hid in text before sending it; not there on yarn dev. */
export interface LogResult { env: WebadminEnv, detail: FeedbackDetail, fileName: string, size: number, text: string, masked?: number }

export const fetchLog = (env: WebadminEnv, autoId: string) => get<LogResult>('/log', { env, autoId })

/** Every mini app with its cell team, and the user's own teams (icons): the Quét log picker */
export const fetchApps = async (env: WebadminEnv) => {
  const r = await get<{ teams: CellTeam[], apps: AppEntry[] }>('/apps', { env })
  return { teams: r.teams, apps: r.apps }
}

export interface ScanListResult { env: WebadminEnv, apps: Array<{ key: string, total: number, autoIds: string[] }>, partial: boolean }
export const fetchScanList = (env: WebadminEnv, from: number, to: number, apps: string[]) =>
  get<ScanListResult>('/scan/list', { env, from: String(from), to: String(to), apps: apps.join(',') })

/** One log read on this machine and reduced to its mount groups of 2+ refIDs */
export const scanLog = (env: WebadminEnv, autoId: string) => get<ScanLogResult>('/scan/log', { env, autoId })

export interface StatsResult extends FeedbackStats {
  env: WebadminEnv
  /** The chosen teams, sorted; empty = every mini app */
  teams: string[]
  /** Mini apps of the chosen teams together */
  teamApps?: number
  total: number
  previousTotal: number
  /** More rows than the proxy reads (10 000): numbers cover the newest ones only */
  partial: boolean
}

/** Totals for the Miniapp home; the proxy counts, so no feedback text comes back. */
export const fetchStats = (env: WebadminEnv, from: number, to: number, teams: string[] = [], fresh = false) =>
  get<StatsResult>('/stats', { env, from: String(from), to: String(to), teams: teams.join(','), fresh: fresh ? '1' : '' })

/* ---------- The chosen cell team, shared by the Miniapp home and Log feedback ---------- */

const TEAMS_KEY = 'miniapp.cellTeams'

/** [] = every mini app; null = never chosen on this browser */
export function savedTeams(): string[] | null {
  try {
    const raw = localStorage.getItem(TEAMS_KEY)
    const value: unknown = raw === null ? null : JSON.parse(raw)
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : null
  } catch { return null }
}
export function saveTeams(teams: string[]): void {
  try { localStorage.setItem(TEAMS_KEY, JSON.stringify(teams)) } catch { /* private mode: not remembered */ }
}

/** Same teams, whatever the order */
export const teamsKey = (teams: string[]): string => [...teams].sort().join(',')

/* ---------- Links into Log feedback with a filter already set ---------- */

export const QUICK_RANGES = ['today', 'yesterday', '7d'] as const
export type QuickRange = typeof QUICK_RANGES[number]

/* ---------- A time range: a quick one, or days the user picks ---------- */

export type RangePreset = QuickRange | 'custom'
export const RANGE_PRESETS: { id: RangePreset, label: string }[] = [
  { id: 'today', label: 'Hôm nay' },
  { id: 'yesterday', label: 'Hôm qua' },
  { id: '7d', label: '7 ngày qua' },
  { id: 'custom', label: 'Tự chọn ngày' },
]
/** Days "YYYY-MM-DD" (Vietnam time); used when preset is 'custom' */
export interface RangeChoice { preset: RangePreset, fromDay: string, toDay: string }
export const MAX_RANGE_DAYS = 31
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

export const todayChoice = (today: string): RangeChoice => ({ preset: 'today', fromDay: today, toDay: today })

/** Why a custom range cannot be used, or '' */
export function rangeProblem(c: RangeChoice, today: string): string {
  if (c.preset !== 'custom') return ''
  if (!DAY_RE.test(c.fromDay) || !DAY_RE.test(c.toDay)) return 'Chọn ngày bắt đầu và ngày kết thúc.'
  if (c.fromDay > c.toDay) return 'Ngày bắt đầu phải trước ngày kết thúc.'
  if (c.toDay > today) return 'Chưa tới ngày kết thúc.'
  if ((vnMidnight(c.toDay) - vnMidnight(c.fromDay)) / DAY_MS + 1 > MAX_RANGE_DAYS) return `Chọn tối đa ${MAX_RANGE_DAYS} ngày.`
  return ''
}

/** [from, to) in epoch ms */
export const rangeBounds = (c: RangeChoice, today: string): { from: number, to: number } =>
  (c.preset === 'custom' ? vnRange(c.fromDay, c.toDay) : quickRange(c.preset, today))

/** Same range, same key (a custom range carries its days) */
export const rangeKey = (c: RangeChoice): string => (c.preset === 'custom' ? `custom:${c.fromDay}:${c.toDay}` : c.preset)

const dm = (day: string) => day.split('-').reverse().slice(0, 2).join('/')
/** "Hôm nay", "7 ngày qua", "01/12 – 07/12", "05/12" */
export function rangeText(c: RangeChoice): string {
  if (c.preset !== 'custom') return RANGE_PRESETS.find(p => p.id === c.preset)!.label
  return c.fromDay === c.toDay ? dm(c.fromDay) : `${dm(c.fromDay)} – ${dm(c.toDay)}`
}

export interface ListLink { env: WebadminEnv, range: RangePreset, fromDay?: string, toDay?: string, apps?: string[], source?: string, search?: string, teams?: string[], kind?: string }

/** /miniapp/feedback?env=…&range=…: Log feedback opens its Webadmin list with these filters and loads it. */
export function feedbackListLink(link: ListLink): string {
  const params = new URLSearchParams({ env: link.env, range: link.range })
  if (link.range === 'custom' && link.fromDay && link.toDay) { params.set('fromDay', link.fromDay); params.set('toDay', link.toDay) }
  if (link.teams?.length) params.set('teams', teamsKey(link.teams))
  if (link.apps?.length) params.set('apps', link.apps.join(','))
  for (const key of ['kind', 'source', 'search'] as const) {
    const v = link[key]
    if (v) params.set(key, v)
  }
  return `/miniapp/feedback?${params}`
}

/** Reads a link made by feedbackListLink; null when the URL has none. */
/** apps=travel,bus (or an old appId=vn.momo.travel link) → keys without vn.momo. */
function linkApps(params: URLSearchParams): string[] {
  const raw = (params.get('apps') ?? params.get('appId') ?? '').split(',')
  return [...new Set(raw.map(a => a.trim().toLowerCase().replace(/^vn\.momo\./, '')).filter(a => /^[a-z0-9][a-z0-9._-]{0,79}$/.test(a)))]
}

export function readListLink(params: URLSearchParams, parseEnv: (v: string | null) => WebadminEnv | null): ListLink | null {
  const env = parseEnv(params.get('env'))
  const range = params.get('range') as RangePreset | null
  if (!env || !range || !RANGE_PRESETS.some(p => p.id === range)) return null
  const fromDay = params.get('fromDay') ?? '', toDay = params.get('toDay') ?? ''
  if (range === 'custom' && (!DAY_RE.test(fromDay) || !DAY_RE.test(toDay))) return null
  const kind = params.get('kind')
  const teams = (params.get('teams') ?? '').split(',').map(t => t.trim()).filter(t => /^[a-z0-9][a-z0-9_-]{0,39}$/.test(t))
  return { env, range, ...(range === 'custom' ? { fromDay, toDay } : {}), teams, kind: kind === 'user' || kind === 'auto' ? kind : '', apps: linkApps(params), source: params.get('source') ?? '', search: params.get('search') ?? '' }
}

/** [from, to) of a quick range, in Vietnam days. */
export function quickRange(range: QuickRange, today: string): { from: number, to: number } {
  if (range === 'yesterday') { const y = addDays(today, -1); return vnRange(y, y) }
  if (range === '7d') return vnRange(addDays(today, -6), today)
  return vnRange(today, today)
}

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
