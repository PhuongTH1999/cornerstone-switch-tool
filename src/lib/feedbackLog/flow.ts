// The path a user took through one mini app, read from a feedback log:
// where they came from, each screen in order, what they did there, and where they went next.
//
// Sources (all optional; a log has what the app version logged):
//   visit start   start miniapp with props {appId}, or MoMoTracker trail_start {app_id}
//   screens       MoMoTracker auto_screen_navigated {app_id, screen_name, pre_screen_name}, onFocusTrack {app_id, screen_name}
//   taps          MoMoTracker *_clicked (see isClick), one tap often logs two events: merged
//   shown         MoMoTracker auto_screen_displayed {screen_name, duration}
//   screenshot    feature_feedback action=screenshot, feature_app_platform action=user_screenshot
//   sheets        auto_bottomsheet_displayed, auto_popup_displayed
//   API           HTTP lines whose header names the app (map_appId), so the app is exact; the SCREEN is by time
//   Cornerstone   calls and block mounts from the Cornerstone report
import type { LogEntry, ParsedLog } from './parse'
import { extractPayload, parseKvMap } from './parse'
import { appLabel } from './analyze'
import { clickLabel, isClick, type CnsReport } from './cornerstone'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')

export type FlowStepKind = 'enter' | 'click' | 'mount' | 'shown' | 'snapshot' | 'sheet' | 'error' | 'api' | 'cns' | 'leave'

export interface FlowStep {
  kind: FlowStepKind
  time: number
  clock: string
  /** Line to open in the full log */
  entry: number
  text: string
  /** What followed, or extra facts */
  note?: string
  /** Shown only under "Tất cả" (API and Cornerstone calls) */
  technical?: boolean
}

export interface FlowScreen {
  id: string
  name: string
  appId: string
  start: number
  end: number
  clock: string
  durationMs: number
  /** auto_screen_displayed duration */
  shownMs?: number
  apiCount: number
  cnsCount: number
  clickCount: number
  errorCount: number
  snapshot: boolean
  steps: FlowStep[]
}

/** The edge into a screen (or out of the last one): how long it took and what led to it. */
export interface FlowEdge { ms: number, via: string }

export interface FlowEnd { label: string, appId: string, entry: number, time: number, clock: string }

export interface FlowVisit {
  start: number
  end: number
  clock: string
  /** Where the user came from: the app and the tap that opened this one */
  from?: FlowEnd & { tap?: string }
  /** Where they went after the last screen */
  to?: FlowEnd
  screens: FlowScreen[]
  /** edges[i] leads into screens[i]; edges[screens.length] leads to `to` */
  edges: FlowEdge[]
  /** No screen events from MoMoTracker or onFocusTrack for this app */
  noScreens: boolean
  /** Taps, screenshot and exit, in plain words (inferred by the tool) */
  summary: string
}

const TRACK = /event: (\w+) \| params: (\{.*)/
/** Hosts and wrappers that are not where the user "went" */
const NOT_A_PLACE = new Set(['vn.momo.compose-global', 'vn.momo.core', ''])
const TAP_MERGE_MS = 150
const TAP_BEFORE_NAV_MS = 1500

function track(e: LogEntry): { name: string, p: Obj } | null {
  if (!e.modules.includes('MoMoTracker')) return null
  const m = TRACK.exec(e.message)
  if (!m) return null
  const p = parseKvMap(m[2])
  return p ? { name: m[1], p } : null
}
const appOf = (p: Obj) => str(p.app_id) || str(p.appId)
const ms = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace('.', ',')} s` : `${Math.max(0, Math.round(n))} ms`)

interface ScreenMark { e: LogEntry, name: string, app: string }

/** Every app the user could have been "in" at a moment: screen events and mini app opens, in time order. */
function placesOf(entries: LogEntry[]): ScreenMark[] {
  const out: ScreenMark[] = []
  for (const e of entries) {
    if (e.kind === 'screen' || e.kind === 'open') {
      const p = extractPayload(e.message)
      if (!isObj(p)) continue
      const app = e.kind === 'open' ? str(p.appId) : str(p.app_id)
      const name = e.kind === 'open' ? str(p.code) || app : str(p.screen_name)
      if (app && name) out.push({ e, name, app })
      continue
    }
    const t = track(e)
    if (t && t.name === 'auto_screen_navigated') {
      const app = appOf(t.p)
      const name = str(t.p.screen_name)
      if (app && name) out.push({ e, name, app })
    }
  }
  return out.sort((a, b) => a.e.time - b.e.time)
}

/** Taps of one app, one per physical tap (events less than 150 ms apart merged, the most telling label kept). */
function tapsOf(entries: LogEntry[], appId?: string): Array<{ e: LogEntry, label: string }> {
  const raw = entries.filter(e => isClick(e) && (!appId || e.apps.includes(appId)))
  const out: Array<{ e: LogEntry, label: string }> = []
  for (const e of raw) {
    const label = clickLabel(e)
    const last = out[out.length - 1]
    if (last && e.time - last.e.time <= TAP_MERGE_MS) { if (!last.label && label) last.label = label; continue }
    out.push({ e, label })
  }
  return out
}

/** Apps the log can draw a flow for: at least one screen of theirs (onFocusTrack or auto_screen_navigated). */
export function appsWithFlow(log: ParsedLog): Set<string> {
  const out = new Set<string>()
  for (const p of placesOf(log.entries)) if (p.e.kind !== 'open') out.add(p.app)
  return out
}

export function buildFlows(log: ParsedLog, cns: CnsReport, appNames: Record<string, string>, appId: string): FlowVisit[] {
  const E = log.entries
  const places = placesOf(E)
  const own = places.filter(p => p.app === appId)

  // Visit starts: mini app opens and trail_start for this app, merged when 2 s apart or less
  const starts: LogEntry[] = []
  for (const e of E) {
    let hit = false
    if (e.kind === 'open') { const p = extractPayload(e.message); hit = isObj(p) && str(p.appId) === appId }
    else { const t = track(e); hit = !!t && t.name === 'trail_start' && appOf(t.p) === appId }
    if (hit && !(starts.length && e.time - starts[starts.length - 1].time <= 2000)) starts.push(e)
  }
  if (!starts.length && own.length) starts.push(own[0].e)
  if (!starts.length) return []
  // The first screen is often logged a few hundred ms before the open line: the visit starts there
  starts.forEach((st, k) => {
    const prevT = k ? starts[k - 1].time : -Infinity
    const early = own.find(p => p.e.kind !== 'open' && p.e.time < st.time && st.time - p.e.time <= 2000 && p.e.time > prevT)
    if (early) starts[k] = { ...st, time: early.e.time, clock: early.e.clock }
  })

  const taps = tapsOf(E, appId)
  const visits: FlowVisit[] = []
  // A for loop, not forEach: a visit can add the next one (the user came back without a new open)
  for (let i = 0; i < starts.length; i++) {
    const s = starts[i]
    const limit = starts[i + 1]?.time ?? Infinity
    const screensMarks = own.filter(p => p.e.time >= s.time - 50 && p.e.time < limit && p.e.kind !== 'open')
      .filter((p, k, list) => !(k > 0 && list[k - 1].name === p.name && p.e.time - list[k - 1].e.time < 300))
    const after = screensMarks.length ? screensMarks[0].e.time : s.time
    // Leaves when another (real) app takes over after the visit began
    const exitMark = places.find(p => p.e.time > after && p.e.time < limit && p.app !== appId && !NOT_A_PLACE.has(p.app) && !p.app.startsWith('vn.momo.core'))
    const marks = exitMark ? screensMarks.filter(p => p.e.time < exitMark.e.time) : screensMarks
    const appEnd = [...E].reverse().find(e => e.time < limit && e.apps.includes(appId))?.time ?? s.time
    // No exit seen: the user was still in the app when the log (or the next visit) ended
    const logEnd = [...E].reverse().find(e => e.time < limit)?.time ?? appEnd
    const end = exitMark ? exitMark.e.time : Math.max(appEnd, logEnd, marks.length ? marks[marks.length - 1].e.time : s.time)

    // Came from: the last place of another app before the start, and the tap just before
    const before = [...places].reverse().find(p => p.e.time <= s.time && p.app !== appId && !NOT_A_PLACE.has(p.app))
    const sp = extractPayload(s.message)
    const startTrack = track(s)
    const fromApp = (isObj(sp) && str(sp.sourceAppIdFromForTracking)) || (startTrack && str(startTrack.p.entry_point_app_id_trigger)) || before?.app || ''
    const openTap = [...E].reverse().find(e => isClick(e) && e.time <= s.time && s.time - e.time <= 3000)
    const from = fromApp ? {
      label: before && before.app === fromApp ? `${appLabel(appNames, fromApp)} · ${before.name}` : appLabel(appNames, fromApp),
      appId: fromApp, entry: (openTap ?? s).index, time: (openTap ?? s).time, clock: (openTap ?? s).clock,
      tap: openTap ? clickLabel(openTap) || undefined : (isObj(sp) ? str(sp.code) || undefined : undefined),
    } : undefined
    const to = exitMark ? { label: `${appLabel(appNames, exitMark.app)} · ${exitMark.name}`, appId: exitMark.app, entry: exitMark.e.index, time: exitMark.e.time, clock: exitMark.e.clock } : undefined

    const inVisit = (t: number) => t >= s.time - 50 && t <= end
    const visitTaps = taps.filter(t => inVisit(t.e.time))
    const screens: FlowScreen[] = marks.map((m, k) => describeScreen(E, cns, m, marks[k + 1]?.e.time ?? end, visitTaps,
      k > 0 ? `từ ${marks[k - 1].name}` : from ? `từ ${from.label}` : undefined,
      marks[k + 1] ? { label: marks[k + 1].name, e: marks[k + 1].e } : to && exitMark ? { label: to.label, e: exitMark.e } : undefined))

    // Edges: into each screen, then out to the next app
    const edgeInto = (t: number, prevT: number, first: boolean): FlowEdge => {
      const tap = [...visitTaps].reverse().find(x => x.e.time <= t && t - x.e.time <= TAP_BEFORE_NAV_MS && x.e.time >= prevT)
      if (tap) return { ms: t - prevT, via: tap.label ? `bấm ${tap.label}` : 'bấm' }
      return { ms: t - prevT, via: first ? 'mở app' : 'tự chuyển' }
    }
    const edges: FlowEdge[] = screens.map((sc, k) => k === 0
      ? { ms: sc.start - (from?.time ?? s.time), via: from?.tap ? `bấm ${from.tap}` : 'mở app' }
      : edgeInto(sc.start, screens[k - 1].start, false))
    if (to) edges.push(screens.length ? edgeInto(to.time, screens[screens.length - 1].start, false) : { ms: to.time - s.time, via: '' })
    if (to && edges.length && edges[edges.length - 1].via === 'tự chuyển') edges[edges.length - 1].via = 'rời app'

    // Plain-words summary
    const labels = visitTaps.map(t => t.label).filter(Boolean)
    const parts: string[] = []
    if (labels.length) parts.push(labels.length > 3 ? `bấm ${labels.length} lần (${labels.slice(0, 5).join(', ')}${labels.length > 5 ? ', …' : ''})` : `bấm ${labels.join(', ')}`)
    if (screens.some(x => x.snapshot)) parts.push('chụp màn hình')
    if (to) parts.push(`rồi sang ${to.label}`)
    const summary = parts.length ? `${screens.length} màn hình trong ${ms(end - s.time)}: ${parts.join(', ')}.` : `${screens.length} màn hình trong ${ms(end - s.time)}.`

    visits.push({ start: s.time, end, clock: s.clock, from, to, screens, edges, noScreens: marks.length === 0, summary })
    // Back in the app later (Back from another app, no new open line): that is a visit too
    if (exitMark) {
      const back = own.find(p => p.e.kind !== 'open' && p.e.time > exitMark.e.time && p.e.time < limit)
      if (back && !(starts[i + 1] && starts[i + 1].time - back.e.time <= 2000)) starts.splice(i + 1, 0, back.e)
    }
  }
  return visits
}

type Tap = { e: LogEntry, label: string }

/** One screen, from its mark until `stop`: what the user did there and what the app did, in time order. */
function describeScreen(E: LogEntry[], cns: CnsReport, m: ScreenMark, stop: number, taps: Tap[], enterNote: string | undefined, next: { label: string, e: LogEntry } | undefined): FlowScreen {
  const appId = m.app
  const start = m.e.time
  const inside = (t: number) => t >= start && t < stop
  const steps: FlowStep[] = []
  let shownMs: number | undefined
  let snapshot = false
  for (const e of E) {
    if (!inside(e.time)) continue
    const t = track(e)
    if (t?.name === 'auto_screen_displayed' && str(t.p.screen_name) === m.name && shownMs === undefined) {
      shownMs = Number(t.p.duration) || undefined
      if (shownMs !== undefined) steps.push({ kind: 'shown', time: e.time, clock: e.clock, entry: e.index, text: `Hiển thị xong sau ${ms(shownMs)}`, note: 'auto_screen_displayed' })
    } else if (t && ((t.name === 'feature_feedback' && str(t.p.action) === 'screenshot') || (t.name === 'feature_app_platform' && str(t.p.action) === 'user_screenshot'))) {
      // One screenshot logs several events, not always in time order: keep the earliest
      const dup = steps.find(x => x.kind === 'snapshot' && Math.abs(e.time - x.time) < 2000)
      if (!dup) steps.push({ kind: 'snapshot', time: e.time, clock: e.clock, entry: e.index, text: 'Người dùng chụp màn hình' })
      else if (e.time < dup.time) Object.assign(dup, { time: e.time, clock: e.clock, entry: e.index })
      snapshot = true
    } else if (t && (t.name === 'auto_bottomsheet_displayed' || t.name === 'auto_popup_displayed') && (appOf(t.p) === appId || str(t.p.screen_name) === m.name)) {
      if (!steps.some(x => x.kind === 'sheet' && e.time - x.time < 1000)) {
        const what = str(t.p.title) && str(t.p.title) !== 'null' ? `"${str(t.p.title)}"` : `<${str(t.p.component_name) || '—'}>`
        steps.push({ kind: 'sheet', time: e.time, clock: e.clock, entry: e.index, text: `${t.name === 'auto_popup_displayed' ? 'Hiện popup' : 'Hiện bottom sheet'} ${what}` })
      }
    } else if (e.kind === 'error' && e.apps.includes(appId)) {
      steps.push({ kind: 'error', time: e.time, clock: e.clock, entry: e.index, text: e.message.slice(0, 160) })
    } else if (e.http && e.apps.includes(appId) && !/cornerstone-portal/.test(e.http.path)) {
      steps.push({ kind: 'api', time: e.time, clock: e.clock, entry: e.index, text: `${e.http.method} ${e.http.path.replace(/^[^/]*\/\/?[^/]+/, '').replace(/\?.*/, '')}`, technical: true })
    }
  }
  for (const tap of taps.filter(t => inside(t.e.time))) {
    steps.push({ kind: 'click', time: tap.e.time, clock: tap.e.clock, entry: tap.e.index, text: tap.label ? `Bấm ${tap.label}` : 'Bấm (log không ghi tên nút)' })
  }
  for (const g of cns.mounts.filter(g => g.appId === appId && inside(g.time))) {
    const sent = g.mounts.filter(x => x.state === 'request').map(x => x.refId)
    steps.push({
      kind: 'mount', time: g.time, clock: g.clock, entry: g.mounts[0].entry,
      text: `Gắn ${g.mounts.length} block${g.refIds.length > 1 ? ` thuộc ${g.refIds.length} refID` : ''}: ${g.mounts.map(x => x.blockId).join(' + ')}`,
      note: sent.length ? `${sent.length < g.mounts.length ? 'chỉ ' : ''}${[...new Set(sent)].join(', ')} gửi request` : 'không block nào gửi request',
    })
  }
  const calls = cns.calls.filter(c => c.appId === appId && inside(c.start) && c.requestEntry !== undefined)
  for (const c of calls) steps.push({ kind: 'cns', time: c.start, clock: c.startClock, entry: c.requestEntry!, text: `Cornerstone ${c.refId}${c.blockId ? ` · ${c.blockId}` : ''}`, note: c.result === 'error' ? 'lỗi' : c.result === 'success' ? 'thành công' : undefined, technical: true })
  steps.sort((a, b) => a.time - b.time)
  steps.unshift({ kind: 'enter', time: start, clock: m.e.clock, entry: m.e.index, text: `Vào ${m.name}`, note: enterNote })
  if (next) steps.push({ kind: 'leave', time: stop, clock: next.e.clock, entry: next.e.index, text: `Sang ${next.label}` })
  return {
    id: `s${m.e.index}`,
    name: m.name,
    appId,
    start, end: stop, clock: m.e.clock, durationMs: stop - start, shownMs,
    apiCount: steps.filter(x => x.kind === 'api').length,
    cnsCount: calls.length,
    clickCount: steps.filter(x => x.kind === 'click').length,
    errorCount: steps.filter(x => x.kind === 'error').length,
    snapshot,
    steps,
  }
}

/** The same screen logged by two sources (onFocusTrack and auto_screen_navigated) this close is one visit. */
const SAME_MARK_MS = 1500

/**
 * The whole session: every screen of every app in order (MoMo home, each mini app, the feedback screen),
 * with the tap or app open that led to each one.
 */
export function buildSessionFlow(log: ParsedLog, cns: CnsReport, appNames: Record<string, string>): FlowVisit | null {
  const E = log.entries
  const marks: ScreenMark[] = []
  for (const p of placesOf(E)) {
    if (p.e.kind === 'open') continue
    const last = marks[marks.length - 1]
    if (last && last.app === p.app && last.name === p.name) continue
    // onFocusTrack and the tracker can disagree on order by a few ms: drop the echo of the screen before
    const prev = marks[marks.length - 2]
    if (last && prev && prev.app === p.app && prev.name === p.name && p.e.time - prev.e.time <= SAME_MARK_MS) continue
    marks.push(p)
  }
  if (!marks.length) return null
  const opens = E.filter(e => {
    if (e.kind === 'open') return true
    const t = track(e)
    return !!t && t.name === 'trail_start'
  }).map(e => {
    const p = e.kind === 'open' ? extractPayload(e.message) : track(e)!.p
    return { e, app: isObj(p) ? str(p.appId) || str(p.app_id) : '' }
  })
  // In the whole session a tap belongs to the screen on show at that moment, whatever app it names
  const allTaps = tapsOf(E)
  const logEnd = E.length ? E[E.length - 1].time : marks[marks.length - 1].e.time
  const screens = marks.map((m, k) => {
    const prev = marks[k - 1]
    const enterNote = prev ? `từ ${prev.app === m.app ? prev.name : `${appLabel(appNames, prev.app)} · ${prev.name}`}` : undefined
    const next = marks[k + 1]
    return describeScreen(E, cns, m, next?.e.time ?? logEnd, allTaps,
      enterNote, next ? { label: next.app === m.app ? next.name : `${appLabel(appNames, next.app)} · ${next.name}`, e: next.e } : undefined)
  })
  const edges: FlowEdge[] = screens.map((sc, k) => {
    if (k === 0) return { ms: 0, via: '' }
    const prevT = screens[k - 1].start
    const opened = sc.appId !== screens[k - 1].appId && opens.some(o => o.app === sc.appId && o.e.time > prevT - 50 && o.e.time <= sc.start + 50)
    const tap = [...allTaps].reverse().find(x => x.e.time <= sc.start && sc.start - x.e.time <= TAP_BEFORE_NAV_MS && x.e.time >= prevT && x.label)
    const via = tap ? `bấm ${tap.label}` : opened ? `mở ${appLabel(appNames, sc.appId)}` : 'tự chuyển'
    return { ms: sc.start - prevT, via }
  })
  const appVisits = screens.filter((s, k) => k === 0 || screens[k - 1].appId !== s.appId).length
  const labels = allTaps.map(t => t.label).filter(Boolean)
  const parts = [`${screens.length} màn hình`, `${appVisits} lượt vào app`]
  if (labels.length) parts.push(`${labels.length} lần bấm có tên nút`)
  if (screens.some(x => x.snapshot)) parts.push('có chụp màn hình')
  return {
    start: screens[0].start, end: logEnd, clock: screens[0].clock,
    screens, edges, noScreens: false,
    summary: `${parts.join(' · ')}, trong ${ms(logEnd - screens[0].start)}.`,
  }
}

const FEEDBACK_SCREEN = /feedback/i
const isFeedbackScreen = (s: FlowScreen) => FEEDBACK_SCREEN.test(s.name) && /^vn\.momo\.(helpcenter|compose-global)$/.test(s.appId)
const isHome = (s: FlowScreen) => s.appId === 'vn.momo.platform' && s.name === 'Home'
/** At most this many screens before the feedback screen */
const BEFORE_FEEDBACK_MAX = 15

/**
 * The part of the session that led to the feedback: from the last time on MoMo Home (or at most 15 screens back)
 * to the feedback screen opened for the feedback that was sent (`sentAt`, the report line), and the feedback
 * screens right after it. Null when the session has no feedback screen.
 */
export function beforeFeedback(v: FlowVisit, sentAt?: number): FlowVisit | null {
  const S = v.screens
  let fb = -1
  for (let i = S.length - 1; i >= 0; i--) {
    if (isFeedbackScreen(S[i]) && (sentAt === undefined || S[i].start <= sentAt)) { fb = i; break }
  }
  if (fb < 0) return null
  while (fb > 0 && isFeedbackScreen(S[fb - 1])) fb--
  let end = fb
  while (end + 1 < S.length && isFeedbackScreen(S[end + 1])) end++
  let start = Math.max(0, fb - BEFORE_FEEDBACK_MAX)
  for (let i = fb - 1; i >= start; i--) if (isHome(S[i])) { start = i; break }
  const screens = S.slice(start, end + 1)
  const edges = v.edges.slice(start, end + 1)
  edges[0] = { ms: 0, via: '' }
  const taps = screens.reduce((n, s) => n + s.clickCount, 0)
  const at = S[fb]
  return {
    ...v,
    start: screens[0].start,
    end: screens[screens.length - 1].end,
    clock: screens[0].clock,
    screens,
    edges,
    summary: `${screens.length} màn hình${taps ? ` · ${taps} lần bấm` : ''} trong ${ms(at.start - screens[0].start)} trước khi mở ${at.name} lúc ${at.clock.slice(0, 8)}.`,
  }
}
