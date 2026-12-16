// What the App Hub page and App Hub Helper (packages/app-hub-helper, on the person's own machine) agree on.
// Shared by both sides: no Node and no DOM in here.

/** Fixed, so the page knows where to look without asking. */
export const HELPER_PORT = 47615
export const HELPER_BASE = `http://127.0.0.1:${HELPER_PORT}`
export const HELPER_APP = 'app-hub-helper'
/** Raised when a change breaks older pages or helpers; the page compares it with the status answer. */
export const HELPER_PROTOCOL = 1
export const HELPER_PACKAGE = '@momo-platform/app-hub-helper'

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

/** What the page tells the person to run. Kept here so there is one place to change how the helper is handed out. */
export const HELPER_COMMAND = `npx ${HELPER_PACKAGE}`
/** The same, for a helper that is too old for the page. */
export const HELPER_UPDATE_COMMAND = `${HELPER_COMMAND}@latest`
