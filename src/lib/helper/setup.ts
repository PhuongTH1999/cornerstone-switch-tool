// "Dev setup": what the helper says is ready on this machine, and what the page shows for it.
// The page only looks and shows commands; it never starts an install.
import { checkHelper, helperFetch, helperState, onHelperState, readPairing, type HelperLink } from './link'
import { HELPER_SETUP_PATH, SETUP_FEATURES, type SetupFeature, type SetupPhone, type SetupStatus } from './protocol'

export const SETUP_PATH = '/setup'
export const FEATURE_NOTE: Record<SetupFeature, string> = {
  claude: 'Agent code chạy trong terminal',
  feedback: 'Đọc crash, log, feedback người dùng',
  android: 'Cần adb + thiết bị hoặc emulator',
  iphone: 'Cần iPhone cắm cáp, Xcode nếu muốn tự bấm',
}

/* ---------- Which machines ---------- */

export interface Device { platform?: string, maxTouchPoints?: number, userAgentData?: { platform?: string, mobile?: boolean } }
/** The commands are for macOS only for now. An iPad also says MacIntel, but has a touch screen. */
export function isMac(device: Device): boolean {
  if (device.userAgentData?.platform) return device.userAgentData.platform === 'macOS' && !device.userAgentData.mobile
  return /^Mac/.test(device.platform ?? '') && !device.maxTouchPoints
}
export const canSetUp = (): boolean => typeof navigator !== 'undefined' && isMac(navigator as Device)

/* ---------- State ---------- */

/**
 * status: the last answer; null until there is one, and again when the helper goes away.
 * problem: old_helper = the helper answers but does not know this question; failed = no usable answer.
 * folded: the person folded the row on Home. doneBefore: all was ready the last time this browser saw the machine.
 */
export interface SetupState { status: SetupStatus | null, checking: boolean, problem: 'old_helper' | 'failed' | null, folded: boolean, doneBefore: boolean }

// The name is from when the row could be hidden: those browsers now get it folded
const FOLDED_KEY = 'appHub.setup.hidden'
const DONE_KEY = 'appHub.setup.done'
const readFlag = (key: string): boolean => { try { return localStorage.getItem(key) === '1' } catch { return false } }
function writeFlag(key: string, on: boolean): void {
  try { if (on) localStorage.setItem(key, '1'); else localStorage.removeItem(key) } catch { /* private mode: not remembered */ }
}

let state: SetupState
let askedAt = 0
let askNo = 0
let inFlight: Promise<void> | null = null
const listeners = new Set<() => void>()

/** Back to a freshly loaded page (also used by the tests). */
export function resetSetup(): void {
  state = { status: null, checking: false, problem: null, folded: readFlag(FOLDED_KEY), doneBefore: readFlag(DONE_KEY) }
  askedAt = 0
  askNo++
  inFlight = null
}
resetSetup()

export const setupState = (): SetupState => state
export function onSetupState(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
function set(next: Partial<SetupState>): void {
  state = { ...state, ...next }
  listeners.forEach(fn => fn())
}

export function foldSetupRow(folded: boolean): void { writeFlag(FOLDED_KEY, folded); set({ folded }) }

// What was true of the machine is not known any more once the helper is gone
onHelperState(() => {
  const { link } = helperState()
  if (link === 'ready' || link === 'unknown' || (!state.status && !state.problem && !inFlight)) return
  askedAt = 0
  askNo++
  inFlight = null
  set({ status: null, checking: false, problem: null })
})

/* ---------- Asking ---------- */

/** null when the answer is not one this page can show. */
export function readSetupStatus(body: unknown): SetupStatus | null {
  const b = body as Partial<SetupStatus> | null
  const ok = !!b && typeof b === 'object' && Array.isArray(b.phones) &&
    SETUP_FEATURES.every(id => typeof b.features?.[id]?.ready === 'boolean' && Array.isArray(b.features[id].items))
  return ok ? b as SetupStatus : null
}
export const allReady = (status: SetupStatus | null): boolean => !!status && SETUP_FEATURES.every(id => status.features[id].ready)

/** The helper looks at several programs, some one after another, each for up to 10 s. */
const CHECK_MS = 35_000
/** Coming back to the tab again and again does not ask each time. */
const FRESH_MS = 10_000

/** Asks the paired helper what is ready. force: the person asked, so do not use the last answer. */
export function loadSetup(force = false): Promise<void> {
  if (inFlight) return inFlight
  if (!force && askedAt && Date.now() - askedAt < FRESH_MS) return Promise.resolve()
  const no = ++askNo
  askedAt = Date.now()
  set({ checking: true })
  const finish = (next: Partial<SetupState>) => { if (no === askNo) { inFlight = null; set({ checking: false, ...next }) } }
  const run = (async () => {
    try {
      const res = await helperFetch(HELPER_SETUP_PATH, { signal: AbortSignal.timeout(CHECK_MS) })
      if (res.status === 404) return finish({ status: null, problem: 'old_helper' })
      const status = res.ok ? readSetupStatus(await res.json().catch(() => null)) : null
      if (!status) return finish({ status: null, problem: 'failed' })
      const done = allReady(status)
      if (no === askNo) writeFlag(DONE_KEY, done)
      finish({ status, problem: null, doneBefore: done })
    } catch {
      // The connection to the helper has its own text
      finish({ status: null, problem: helperState().link === 'ready' ? 'failed' : null })
    }
  })()
  inFlight = run
  return run
}

/** The person came back to the tab, maybe from the Terminal. Never makes the browser ask anything. */
export function lookAgain(): void {
  const { link } = helperState()
  if (link === 'ready') void loadSetup()
  else if (readPairing()) void checkHelper()
}

/** "Kiểm tra lại": also when the helper was restarted in between. */
export async function recheckSetup(): Promise<void> {
  if (await checkHelper({ click: true }) === 'ready') await loadSetup(true)
}

/* ---------- What to show ---------- */

export interface FeatureView { tone: 'ok' | 'half' | 'none', text: string }
export function featureView(id: SetupFeature, link: HelperLink, { status, checking, problem }: SetupState): FeatureView {
  if (link === 'unknown' || (link === 'ready' && !status && (checking || !problem))) return { tone: 'none', text: 'Đang kiểm tra…' }
  if (link !== 'ready' || !status) return { tone: 'none', text: 'Chưa xác minh' }
  const { ready, items } = status.features[id]
  if (ready) return { tone: 'ok', text: 'Sẵn sàng' }
  const needed = items.filter(item => !item.optional)
  const missing = needed.filter(item => !item.ready && !item.unknown)
  if (!missing.length) return { tone: 'none', text: 'Chưa xác minh' }
  // Its one tool is there: what is left is the sign-in. Without the tool, the sign-in is not worth naming
  if (id === 'feedback') return { tone: 'half', text: missing.some(item => item.id === 'webadmin_cli') ? 'Thiếu: Webadmin CLI' : 'Chưa kết nối' }
  return { tone: 'half', text: `Thiếu: ${missing.map(item => item.label).join(', ')}` }
}
/** What the setup command may not be able to fix alone. momo-perf has a download button instead. */
export const missingNotes = (id: SetupFeature, status: SetupStatus | null): string[] =>
  status?.features[id].items.filter(item => !item.optional && !item.ready && item.note && item.id !== 'momo_perf').map(item => item.note!) ?? []
/** Missing for sure, not just a check that failed. started: already downloaded, so a failed check does not take the code away. */
export const needsPerf = (id: SetupFeature, status: SetupStatus | null, started = false): boolean =>
  !!status?.features[id].items.some(item => item.id === 'momo_perf' && !item.ready && (started || !item.unknown))
export const hasXcode = (status: SetupStatus | null): boolean => !!status?.features.iphone.items.some(item => item.id === 'xcode' && item.ready)

/** A phone that is plugged in. warn: the part to fix, then how. */
export interface PhoneView { name: string, text?: string, warn?: string, fix?: string }
export function phoneView({ name, serial, state: is, momoUat, note }: SetupPhone): PhoneView {
  const who = name || `Máy ${serial}`
  if (is === 'unauthorized') return { name: who, warn: 'chưa cho phép.', fix: note ?? 'Mở khóa máy, bấm Cho phép.' }
  if (is === 'offline') return { name: who, warn: 'không phản hồi.', fix: note ?? 'Rút cáp rồi cắm lại.' }
  // The note only says the same again
  if (momoUat === false) return { name: who, warn: 'chưa có app MoMo bản UAT.' }
  const text = is === 'plugged_in' ? 'đã cắm cáp' : 'đã kết nối'
  return note ? { name: who, text: `${text}.`, fix: note } : { name: who, text }
}

/**
 * Home: the row of 4, or one line when there is nothing to set up. A machine that was complete is not shown as
 * "to do" again only because the helper is not running today.
 */
export type HomeView = 'nothing' | 'row' | 'ready' | 'checking' | 'away'
export function homeView(mac: boolean, link: HelperLink, setup: SetupState): HomeView {
  if (!mac) return 'nothing'
  if (link === 'ready' && setup.status) return allReady(setup.status) ? 'ready' : 'row'
  if (!setup.doneBefore || setup.problem) return 'row'
  return link === 'ready' || link === 'unknown' ? 'checking' : 'away'
}
/** Next to the title on Home, in a few words. */
export function stateLine(link: HelperLink, { status, checking, problem }: SetupState): string {
  if (link === 'ready' && status) return `${SETUP_FEATURES.filter(id => status.features[id].ready).length}/${SETUP_FEATURES.length} sẵn sàng`
  if (link === 'unknown' || (link === 'ready' && (checking || !problem))) return 'Đang kiểm tra…'
  return link === 'ready' ? 'Chưa xác minh' : 'Chưa kết nối'
}
