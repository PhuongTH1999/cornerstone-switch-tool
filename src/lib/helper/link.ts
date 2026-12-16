// Page side of App Hub Helper: which proxy to call (the one on yarn dev, or the helper), whether this page may
// call the helper now, and whether this browser is paired.
// No React in here: the server code imports the Webadmin client, which imports this.
import { isLocalHost } from '../webadmin/feedbackProxy'
import { HELPER_APP, HELPER_BASE, HELPER_PAIR_PATH, HELPER_PROTOCOL, HELPER_STATUS_PATH, HELPER_UNPAIR_PATH, bearer, proofMessage, type HelperError, type HelperErrorCode, type HelperStatus, type PairResponse } from './protocol'
import { linkText } from './text'

export type HelperLink =
  /** Paired, not asked yet on this visit */
  | 'unknown'
  /** This browser is not paired */
  | 'none'
  /** Paired, but the browser will ask the person first: only after a click */
  | 'ask'
  /** The person chose Chặn in the browser */
  | 'blocked'
  /** Nothing answers, and the browser is not in the way */
  | 'off'
  /** Nothing answers, and it could be either: the browser does not say */
  | 'off_or_blocked'
  /** Something answers on the port, but not to this page, or it cannot prove it is the helper this browser paired with */
  | 'refused'
  | 'old_helper'
  | 'old_page'
  /** The helper is there and waits for the code */
  | 'code'
  /**
   * Whoever answers does not know this browser's pairing. Any program on the port can say so, so the pairing is kept:
   * only a new one replaces it, and only the person removes it.
   */
  | 'revoked'
  | 'ready'

/**
 * web: this App Hub has no local proxy, so the helper is the way to the machine.
 * epoch: goes up when the connection comes back, is made or is removed; pages check again when it changes.
 */
export interface HelperState { link: HelperLink, web: boolean, epoch: number }

/** id names the pairing for the helper and is not a secret; the token is. */
export type HelperPairing = PairResponse
const PAIRING_KEY = 'appHub.helper.pairing'
export function readPairing(): HelperPairing | null {
  try {
    const v = JSON.parse(localStorage.getItem(PAIRING_KEY) ?? 'null') as Partial<HelperPairing> | null
    return typeof v?.id === 'string' && typeof v.token === 'string' && v.id && v.token ? { id: v.id, token: v.token } : null
  } catch { return null }
}
function storePairing(pairing: HelperPairing | null): void {
  try { if (pairing) localStorage.setItem(PAIRING_KEY, JSON.stringify(pairing)); else localStorage.removeItem(PAIRING_KEY) } catch { /* private mode: pair again next time */ }
}

const pageHost = (): string => (typeof location === 'undefined' ? 'localhost' : location.host)

/** A proxy on the same address only exists on this machine (yarn dev); on localhost the first call tells. */
let localProxy: 'unknown' | 'yes' | 'no'
let state: HelperState
let inFlight: Promise<HelperLink> | null
let checkNo = 0
/** When the helper last proved who it is; 0: prove it again before the token goes out. */
let provenAt = 0
/** A proof is only trusted for a short while: the helper may stop and another program may take the port. */
const PROOF_MS = 30_000
const listeners = new Set<() => void>()

/** Back to a freshly loaded page (also used by the tests). */
export function resetHelper(): void {
  localProxy = isLocalHost(pageHost()) ? 'unknown' : 'no'
  state = { link: readPairing() ? 'unknown' : 'none', web: localProxy === 'no', epoch: 0 }
  inFlight = null
  provenAt = 0
}
resetHelper()

export const helperState = (): HelperState => state
export function onHelperState(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
function set(next: Partial<HelperState>): void {
  const merged = { ...state, ...next }
  if (merged.link === state.link && merged.web === state.web && merged.epoch === state.epoch) return
  state = merged
  listeners.forEach(fn => fn())
}
function setLink(link: HelperLink): HelperLink {
  const back = link === 'ready' && state.link !== 'ready' && state.link !== 'unknown'
  const gone = link === 'revoked' && state.link !== 'revoked'
  provenAt = link === 'ready' ? Date.now() : 0
  set({ link, epoch: state.epoch + (back || gone ? 1 : 0) })
  return link
}

export class HelperLinkError extends Error {
  readonly code: string
  constructor(readonly link: HelperLink) {
    super(link === 'ready' ? 'Kết nối tới máy của bạn bị ngắt giữa chừng. Thử lại.' : linkText(link).short)
    this.code = link === 'ready' ? 'network' : link === 'none' || link === 'code' || link === 'unknown' ? 'unavailable' : `helper_${link}`
  }
}
/** The connection to the helper is the problem, not what was asked. */
export const isLinkCode = (code: string): boolean => code === 'unavailable' || code.startsWith('helper_')

/* ---------- The browser's own permission ---------- */

export type LoopbackPermission = PermissionState | 'unknown' | 'not_needed'
/** The same permission under its current name, then the one Chrome 142 started with. */
const PERMISSION_NAMES = ['loopback-network', 'local-network-access']

/** May this page call the machine? unknown: the browser has no such permission, or does not say. */
export async function loopbackPermission(): Promise<LoopbackPermission> {
  // A page already on this machine is not asked about
  if (isLocalHost(pageHost())) return 'not_needed'
  for (const name of PERMISSION_NAMES) {
    try { return (await navigator.permissions.query({ name: name as PermissionName })).state } catch { /* this browser does not know the name */ }
  }
  return 'unknown'
}

/* ---------- Asking the helper ---------- */

const ANSWER_MS = 5000
/** One call to the helper. wait: the browser may be asking the person, so there is no time limit. */
function call(path: string, init: RequestInit = {}, wait = false, signal?: AbortSignal): Promise<Response> {
  const stop = new AbortController()
  const timer = wait ? undefined : setTimeout(() => stop.abort(), ANSWER_MS)
  const onAbort = () => stop.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  return fetch(`${HELPER_BASE}${path}`, { ...init, signal: stop.signal, cache: 'no-store', credentials: 'omit' })
    .finally(() => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort) })
}

async function whyNoAnswer(): Promise<HelperLink> {
  const permission = await loopbackPermission()
  if (permission === 'denied') return 'blocked'
  if (permission === 'prompt') return 'off_or_blocked'
  // A page the helper does not know gets no readable answer; no-cors still tells whether something is there
  if (await call(HELPER_STATUS_PATH, { mode: 'no-cors' }).then(() => true, () => false)) return 'refused'
  return permission === 'unknown' ? 'off_or_blocked' : 'off'
}

/* ---------- Is it really the helper this browser paired with? ---------- */

const utf8 = (text: string) => new TextEncoder().encode(text)
const base64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** Only who knows the token (or its SHA-256, which is what the helper keeps) can make the proof for a fresh nonce. */
export async function checkProof(pairing: HelperPairing, origin: string, nonce: string, proof: unknown): Promise<boolean> {
  if (typeof proof !== 'string' || !/^[0-9a-f]{64}$/.test(proof)) return false
  const { subtle } = crypto
  const key = await subtle.importKey('raw', await subtle.digest('SHA-256', utf8(pairing.token)), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  return subtle.verify('HMAC', key, Uint8Array.from(proof.match(/../g)!, hex => parseInt(hex, 16)), utf8(proofMessage(origin, pairing.id, nonce)))
}

/** proven: the answer carries the right proof for this browser's pairing. */
export function linkFromStatus(body: Partial<HelperStatus> | null, hadPairing: boolean, proven: boolean): HelperLink {
  if (!body || body.app !== HELPER_APP || typeof body.protocol !== 'number') return 'refused'
  if (body.protocol < HELPER_PROTOCOL) return 'old_helper'
  if (body.protocol > HELPER_PROTOCOL) return 'old_page'
  if (body.paired) return proven ? 'ready' : 'refused'
  return hadPairing ? 'revoked' : 'code'
}

/** Asks who is on the port. The token itself is never sent here. Throws when nothing answers. */
async function askStatus(pairing: HelperPairing | null, wait: boolean, signal?: AbortSignal): Promise<HelperLink> {
  const nonce = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const res = await call(pairing ? `${HELPER_STATUS_PATH}?${new URLSearchParams({ id: pairing.id, nonce })}` : HELPER_STATUS_PATH, {}, wait, signal)
  const body = res.ok ? await res.json().catch(() => null) as Partial<HelperStatus> | null : null
  const proven = !!pairing && !!body?.paired && await checkProof(pairing, location.origin, nonce, body.proof).catch(() => false)
  return linkFromStatus(body, !!pairing, proven)
}

async function ask(click: boolean, signal?: AbortSignal): Promise<HelperLink> {
  const pairing = readPairing()
  if (!click && !pairing) return 'none'
  const permission = await loopbackPermission()
  if (permission === 'denied') return 'blocked'
  if (!click && permission === 'prompt') return 'ask'
  try {
    return await askStatus(pairing, click && (permission === 'prompt' || permission === 'unknown'), signal)
  } catch {
    return signal?.aborted ? state.link : whyNoAnswer()
  }
}

/**
 * Is the helper there and paired? Without a click it is only called when this browser is paired and will not ask
 * the person anything.
 */
export function checkHelper(opts: { click?: boolean, signal?: AbortSignal } = {}): Promise<HelperLink> {
  if (!opts.click && inFlight) return inFlight
  const no = ++checkNo
  const run: Promise<HelperLink> = ask(!!opts.click, opts.signal).then(link => {
    // Only the newest check counts
    if (no !== checkNo && inFlight && inFlight !== run) return inFlight
    if (no !== checkNo || opts.signal?.aborted) return state.link
    // Never paired: the answer is for the pairing dialog; for the rest of the page nothing was lost
    setLink(readPairing() ? link : 'none')
    return link
  }).finally(() => { if (inFlight === run) inFlight = null })
  inFlight = run
  return run
}

/* ---------- Pairing ---------- */

export type PairResult = { ok: true } | { ok: false, error: HelperErrorCode | 'no_answer', message: string }

export async function pairHelper(code: string): Promise<PairResult> {
  let res: Response
  try {
    res = await call(HELPER_PAIR_PATH, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })
  } catch {
    checkNo++
    const link = setLink(await whyNoAnswer())
    return { ok: false, error: 'no_answer', message: linkText(link).short }
  }
  const body = await res.json().catch(() => null) as (Partial<PairResponse> & Partial<HelperError>) | null
  if (!res.ok || !body?.id || !body.token) return { ok: false, error: body?.error ?? 'bad_request', message: body?.message ?? `Helper báo lỗi ${res.status}.` }
  storePairing({ id: body.id, token: body.token })
  checkNo++
  setLink('ready')
  return { ok: true }
}

/** Removes the pairing here, and on the helper when it answers and proves who it is. */
export async function unpairHelper(): Promise<void> {
  const pairing = readPairing()
  storePairing(null)
  checkNo++
  inFlight = null
  provenAt = 0
  set({ link: 'none', epoch: state.epoch + 1 })
  if (!pairing || (await loopbackPermission()) === 'denied') return
  if (await askStatus(pairing, false).catch(() => 'off') !== 'ready') return
  await call(HELPER_UNPAIR_PATH, { method: 'POST', headers: { Authorization: bearer(pairing.token) } }).catch(() => undefined)
}

/* ---------- Calls to /ai-proxy and /webadmin-proxy ---------- */

const fromProxy = (res: Response): boolean => /application\/json|text\/event-stream/.test(res.headers.get('content-type') ?? '')

const proven = (): boolean => state.link === 'ready' && Date.now() - provenAt < PROOF_MS
/** A call failed: whoever is on the port now has to prove itself again, and an older check does not count. */
function recheck(): Promise<HelperLink> {
  provenAt = 0
  inFlight = null
  return checkHelper()
}

/**
 * Calls a local proxy path: the same address on yarn dev, the helper on a site without that proxy.
 * The helper token goes to the helper only. Throws HelperLinkError when the helper cannot be used.
 */
export async function proxyFetch(path: string, init: RequestInit = {}): Promise<Response> {
  if (localProxy !== 'no') {
    const res = await fetch(path, { ...init, cache: 'no-store' })
    if (fromProxy(res)) localProxy = 'yes'
    // A site without the proxy answers with its own page (index.html) or a 404 page
    if (localProxy === 'yes' || res.status >= 500) return res
    localProxy = 'no'
    set({ web: true })
  }
  return helperFetch(path, init)
}

/** Calls the helper itself, on yarn dev too. Throws HelperLinkError when it cannot be used. */
export async function helperFetch(path: string, init: RequestInit = {}): Promise<Response> {
  if (!proven()) await checkHelper()
  if (!proven()) throw new HelperLinkError(state.link)
  const pairing = readPairing()
  if (!pairing) throw new HelperLinkError(setLink('none'))
  let res: Response
  try {
    res = await fetch(`${HELPER_BASE}${path}`, { ...init, headers: { ...init.headers as Record<string, string>, Authorization: bearer(pairing.token) }, cache: 'no-store', credentials: 'omit' })
  } catch (err) {
    if (init.signal?.aborted) throw err
    throw new HelperLinkError(await recheck())
  }
  if (res.status === 401) {
    const body = await res.clone().json().catch(() => null) as Partial<HelperError> | null
    if (body?.error === 'not_paired') throw new HelperLinkError(setLink('revoked'))
  }
  return res
}

/** After an answer stopped halfway: the connection problem behind it, or null when the helper is still fine. */
export async function helperLost(): Promise<HelperLinkError | null> {
  if (!state.web) return null
  const link = await recheck()
  return link === 'ready' ? null : new HelperLinkError(link)
}
