// Who may use the helper: a 6-digit code read off the terminal gives one browser page a token.
// Only the token's hash is kept (helper.json, readable by this user alone), together with the page it belongs to.
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { NONCE_RE, PAIR_CODE_LENGTH, PAIR_CODE_TTL_MS, PAIR_MAX_TRIES, PAIR_MAX_TRIES_TOTAL, PAIR_TOKEN_TTL_MS, cleanPairCode, proofMessage, type PairErrorCode } from '../../../src/lib/helper/protocol'
import { readJson, writePrivateJson } from './privateFile'

/** Oldest pairings go first beyond this, so the file cannot grow for ever. */
const MAX_PAIRINGS = 50

interface SavedPairing { id: string, origin: string, hash: string, expiresAt: number }
export type PairResult = { ok: true, id: string, token: string } | { ok: false, status: number, error: PairErrorCode, message: string }

const sha256 = (text: string): Buffer => createHash('sha256').update(text).digest()
const sameHash = (a: Buffer, hex: string): boolean => timingSafeEqual(a, Buffer.from(hex, 'hex'))

function isSaved(v: unknown): v is SavedPairing {
  const p = v as SavedPairing | null
  return !!p && typeof p.id === 'string' && typeof p.origin === 'string' && typeof p.hash === 'string' && /^[0-9a-f]{64}$/.test(p.hash) && Number.isFinite(p.expiresAt)
}

export interface PairingOptions {
  file: string
  /** A new code to show in the terminal. */
  onCode?: (code: string) => void
  /** The pairing works now but could not be saved, so it ends with this run. */
  onSaveFailed?: () => void
  now?: () => number
}

export class Pairing {
  private saved: SavedPairing[] = []
  private code: { hash: Buffer, expiresAt: number, triesLeft: number } | null = null
  /** Wrong tries since the last pairing, over every code: without an end, a program could guess for hours. */
  private wrongTries = 0
  private readonly now: () => number

  constructor(private readonly o: PairingOptions) {
    this.now = o.now ?? Date.now
    const list = (readJson(o.file) as { pairings?: unknown } | null | undefined)?.pairings
    if (Array.isArray(list)) this.saved = list.filter(isSaved)
  }

  private live(): SavedPairing[] {
    return this.saved.filter(p => p.expiresAt > this.now())
  }

  private save(): void {
    this.saved = this.live().slice(-MAX_PAIRINGS)
    try { writePrivateJson(this.o.file, { pairings: this.saved }) } catch { this.o.onSaveFailed?.() }
  }

  /** Pages that can connect without a code, from earlier runs. */
  origins(): string[] {
    return [...new Set(this.live().map(p => p.origin))]
  }

  /** Makes a new code (the old one stops working) and shows it. False when pairing is closed. */
  newCode(): boolean {
    this.code = null
    if (this.wrongTries >= PAIR_MAX_TRIES_TOTAL) return false
    const code = String(randomInt(10 ** PAIR_CODE_LENGTH)).padStart(PAIR_CODE_LENGTH, '0')
    this.code = { hash: sha256(code), expiresAt: this.now() + PAIR_CODE_TTL_MS, triesLeft: PAIR_MAX_TRIES }
    this.o.onCode?.(code)
    return true
  }

  pair(origin: string, value: unknown): PairResult {
    const closed: PairResult = { ok: false, status: 429, error: 'too_many_tries', message: 'Nhập sai quá nhiều lần. Trong Terminal, bấm Ctrl+C rồi chạy lại helper để lấy mã mới.' }
    if (this.wrongTries >= PAIR_MAX_TRIES_TOTAL) return closed
    const current = this.code
    if (!current || current.expiresAt <= this.now()) {
      this.newCode()
      return { ok: false, status: 410, error: 'code_expired', message: 'Mã đã dùng hoặc hết hạn. Nhập mã mới đang hiện trong Terminal.' }
    }
    const code = cleanPairCode(value)
    if (!code || !timingSafeEqual(sha256(code), current.hash)) {
      current.triesLeft--
      this.wrongTries++
      const left = Math.min(current.triesLeft, PAIR_MAX_TRIES_TOTAL - this.wrongTries)
      if (left > 0) return { ok: false, status: 400, error: 'bad_code', message: `Mã không đúng, còn ${left} lần thử. Xem lại mã trong Terminal.` }
      if (!this.newCode()) return closed
      return { ok: false, status: 429, error: 'too_many_tries', message: 'Nhập sai quá nhiều lần nên mã đã đổi. Nhập mã mới đang hiện trong Terminal.' }
    }
    this.code = null
    this.wrongTries = 0
    const token = randomBytes(32).toString('base64url')
    const id = randomBytes(12).toString('base64url')
    this.saved.push({ id, origin, hash: sha256(token).toString('hex'), expiresAt: this.now() + PAIR_TOKEN_TTL_MS })
    this.save()
    return { ok: true, id, token }
  }

  /** Does this token work for this page? */
  check(origin: string, token: string): boolean {
    if (!token) return false
    const hash = sha256(token)
    return this.live().some(p => p.origin === origin && sameHash(hash, p.hash))
  }

  /** Shows the page that this is the helper it paired with (HelperStatus); null when the pairing is not known. */
  prove(origin: string, id: string, nonce: string): string | null {
    if (!NONCE_RE.test(nonce)) return null
    const p = this.live().find(s => s.id === id && s.origin === origin)
    return p ? createHmac('sha256', Buffer.from(p.hash, 'hex')).update(proofMessage(origin, id, nonce)).digest('hex') : null
  }

  revoke(origin: string, token: string): void {
    const hash = sha256(token)
    this.saved = this.saved.filter(p => !(p.origin === origin && sameHash(hash, p.hash)))
    this.save()
  }
}
