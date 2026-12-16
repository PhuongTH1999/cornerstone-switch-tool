// What the App Hub page and App Hub Helper (packages/app-hub-helper, on the person's own machine) agree on.
// Shared by both sides: no Node and no DOM in here.
import { version as HELPER_VERSION } from '../../../packages/app-hub-helper/package.json'

/** Fixed, so the page knows where to look without asking. */
export const HELPER_PORT = 47615
export const HELPER_BASE = `http://127.0.0.1:${HELPER_PORT}`
export const HELPER_APP = 'app-hub-helper'
/** Raised when a change breaks older pages or helpers; the page compares it with the status answer. */
export const HELPER_PROTOCOL = 1

/** Answers Claude Code may write at the same time through the helper. */
export const MAX_HELPER_CHATS = 3

export const HELPER_STATUS_PATH = '/helper/status'
export const HELPER_PAIR_PATH = '/helper/pair'
export const HELPER_UNPAIR_PATH = '/helper/unpair'

/** Pages that may call the helper: compared whole, no wildcards. `--origin` adds more for testing. */
export const HELPER_ORIGINS: readonly string[] = ['https://momo-app-hub.vercel.app', 'https://cornerstone-switch-tool.vercel.app']

export const PAIR_CODE_LENGTH = 6
export const PAIR_CODE_TTL_MS = 5 * 60_000
/** Wrong tries one code allows; then the terminal shows a new one. */
export const PAIR_MAX_TRIES = 5
/** Wrong tries over all codes since the last successful pairing; then pairing closes until the helper is restarted. */
export const PAIR_MAX_TRIES_TOTAL = 15
export const PAIR_TOKEN_TTL_MS = 30 * 24 * 60 * 60_000

/**
 * GET /helper/status?id=<pairing id>&nonce=<nonce>: is the helper there, and does it know this browser?
 * The token is never sent here. Any program could be listening on the port, so the page first asks for a proof that only
 * the helper it paired with can make, and sends the token only after checking it.
 *
 * proof = hex(HMAC-SHA256(key = SHA-256(token) as 32 bytes, message = proofMessage(page origin, id, nonce)))
 * nonce: 32 fresh random bytes as base64url, new for every check.
 *
 * What is left: the helper stops after the check and another program takes the port before the next call. So check again
 * after any failed call, and do not rely on an old check.
 */
export interface HelperStatus {
  app: typeof HELPER_APP
  version: string
  protocol: number
  /** Which build it is: the start of its own file's SHA-256. Missing in older helpers. */
  build?: string
  /** The id belongs to a working pairing of this page. Always false without id and nonce. */
  paired: boolean
  /** Only when paired. */
  proof?: string
}
export const proofMessage = (origin: string, id: string, nonce: string): string => [HELPER_APP, HELPER_PROTOCOL, origin, id, nonce].join('\n')
export const NONCE_RE = /^[A-Za-z0-9_-]{43}$/

/** POST /helper/pair */
export interface PairRequest { code: string }
/** id names the pairing and is not a secret; keep both. */
export interface PairResponse { id: string, token: string }

export type PairErrorCode = 'bad_code' | 'code_expired' | 'too_many_tries'
/**
 * not_paired (401): no token, or it is expired, revoked or from another page.
 * too_many_chats (429): MAX_HELPER_CHATS answers are already being written.
 * not_in_helper (403): something the helper never does, such as API keys or an AI other than claude_code.
 */
export type HelperErrorCode = PairErrorCode | 'not_paired' | 'not_in_helper' | 'too_many_chats' | 'origin_not_allowed' | 'not_local' | 'bad_request' | 'not_found'
/** message is Vietnamese and can be shown as it is. */
export interface HelperError { success: false, error: HelperErrorCode, message: string }

/** "482 913" → "482913"; null when it is not a full code. */
export function cleanPairCode(value: unknown): string | null {
  const code = typeof value === 'string' ? value.replace(/\s+/g, '') : ''
  return new RegExp(`^\\d{${PAIR_CODE_LENGTH}}$`).test(code) ? code : null
}

export const bearer = (token: string): string => `Bearer ${token}`
/** The token in an Authorization header; '' when there is none. */
export const readBearer = (header: string | undefined): string => /^Bearer (\S+)$/.exec(header ?? '')?.[1] ?? ''

/* ---------- Handing the helper out ---------- */

/** Where the package is served from: App Hub itself, so nobody needs a registry or a login. */
export const HELPER_SITE = HELPER_ORIGINS[0]
/** Set by the web build from the package's content; missing on yarn dev and in tests. */
declare const HELPER_BUILD_ID: string | undefined
/** npx keeps using its saved copy for as long as the address stays the same, so every change of the package gets a new one. */
export const helperFile = (version: string, build?: string): string => `app-hub-helper-${version}${build ? `-${build}` : ''}.tgz`

export const SETUP_FEATURES = ['claude', 'feedback', 'android', 'iphone'] as const
export type SetupFeature = typeof SETUP_FEATURES[number]
/** The names people see, on the page and in the terminal. The command words above stay as they are. */
export const SETUP_FEATURE_NAME: Record<SetupFeature, string> = { claude: 'Claude Code CLI', feedback: 'Log & feedback', android: 'Profiling Android', iphone: 'Profiling iOS' }

/** What yarn dev puts in its page (server/helperPackage.ts): the helper built on this machine. Never in a web build. */
export interface LocalHelper { file: string, ok: boolean }
export const LOCAL_HELPER = '__APP_HUB_HELPER__'

export interface HelperCommands { start: string, setup: (what: SetupFeature | 'all') => string, remove: string, problem: string }
const shellWord = (text: string): string => (/^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`)

/**
 * What the page tells the person to run; '' with a problem when nothing would work, so a broken command is never shown.
 * build: the package made by this web build. local and page: yarn dev's own helper, and the address the page is open at.
 */
export function helperCommands(o: { build?: string, local?: LocalHelper, page?: string }): HelperCommands {
  const none = (problem: string): HelperCommands => ({ start: '', setup: () => '', remove: '', problem })
  // Without Node.js the helper cannot say anything itself, so the command opens the page to get it.
  // The quotes and the space before ";" matter: zsh turns a pasted `https://nodejs.org;` into `https://nodejs.org\;`, and then nothing after it runs.
  const withNode = (tool: string, command: string) => `command -v ${tool} >/dev/null || open "https://nodejs.org" ; ${command}`
  if (o.build) {
    const start = `npx ${HELPER_SITE}/${helperFile(HELPER_VERSION, o.build)}`
    return { start, setup: what => withNode('npx', `${start} setup ${what}`), remove: `${start} remove`, problem: '' }
  }
  if (!o.local) return none('Bản App Hub này thiếu App Hub Helper nên chưa có lệnh để chạy. Hãy báo người quản lý App Hub.')
  if (!o.local.ok) return none('Chưa dựng được App Hub Helper trên máy này nên chưa có lệnh để chạy. Xem lỗi ở cửa sổ đang chạy yarn dev.')
  if (!/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(o.page ?? '')) return none('App Hub Helper chỉ dùng được khi mở trang này bằng địa chỉ localhost.')
  const start = `node ${shellWord(o.local.file)}`
  const origin = ` --origin ${shellWord(o.page!)}`
  return { start: start + origin, setup: what => withNode('node', `${start} setup ${what}${origin}`), remove: `${start} remove`, problem: '' }
}

const page = globalThis as { [LOCAL_HELPER]?: LocalHelper, location?: { origin: string } }
const commands = helperCommands({ build: typeof HELPER_BUILD_ID === 'string' ? HELPER_BUILD_ID : undefined, local: page[LOCAL_HELPER], page: page.location?.origin })
/** '' when there is none: show HELPER_PROBLEM instead. An older helper is updated with the same command. */
export const HELPER_COMMAND = commands.start
export const HELPER_UPDATE_COMMAND = HELPER_COMMAND
export const setupCommand = commands.setup
/** Clears App Hub off the machine again; it asks in the terminal before each step. The page has no way to do it. */
export const REMOVE_COMMAND = commands.remove
/** What it does, in the same words on the page and in the terminal. */
export const REMOVE_NOTE = 'Xóa ghép nối và dữ liệu App Hub trên máy này, rồi gỡ những công cụ do lệnh setup đã cài, hỏi bạn trước từng bước. Giữ lại: công cụ bạn có từ trước, Homebrew, Node.js, đăng nhập Claude và Webadmin.'
/** Why there is no command to show; '' when there is one. */
export const HELPER_PROBLEM = commands.problem

/* ---------- Setting up the machine ---------- */

/** GET /helper/setup, token needed. Only looks: the page can never start an install. */
export const HELPER_SETUP_PATH = '/helper/setup'

export type SetupItemId = 'claude_code' | 'claude_login' | 'webadmin_cli' | 'webadmin_login' | 'adb' | 'momo_perf' | 'libimobiledevice' | 'appium' | 'xcode'
export interface SetupItem {
  id: SetupItemId
  /** "đăng nhập Webadmin": fits after "Còn thiếu: ". */
  label: string
  ready: boolean
  version?: string
  /** Nice to have: does not count for the feature's ready. */
  optional?: true
  /** The check itself failed or took too long, so ready is false but nobody knows. */
  unknown?: true
  /** Vietnamese, can be shown as it is: what to do about it. */
  note?: string
}
export interface SetupFeatureStatus {
  /** Every item that is not optional is ready. A missing phone does not count. */
  ready: boolean
  items: SetupItem[]
}
export interface SetupPhone {
  kind: 'android' | 'iphone'
  /** "Pixel 8"; '' when the phone does not say (an Android phone that has not allowed this Mac). */
  name: string
  /** Shortened: "R58N…41VZ", or "…1VZ" for a short one. */
  serial: string
  /**
   * ready: connected. unauthorized: the phone has not allowed this Mac. offline: plugged in, not answering.
   * plugged_in: an iPhone is there, but only the phone knows whether it trusts this Mac (asking would pop up a question).
   */
  state: 'ready' | 'unauthorized' | 'offline' | 'plugged_in'
  /** The UAT build of MoMo is on it; missing when it cannot be told. */
  momoUat?: boolean
  note?: string
}
export interface SetupStatus {
  /** process.platform on the machine. Setup commands work on 'darwin' only. */
  platform: string
  /** The Node.js the helper runs on. ok false: fine for the helper, too old for Appium. Missing in older helpers. */
  node?: { version: string, ok: boolean, note?: string }
  features: Record<SetupFeature, SetupFeatureStatus>
  phones: SetupPhone[]
  /** adb is installed but not running, and the page must not start it: Android phones cannot be seen. */
  adbStopped?: true
}
