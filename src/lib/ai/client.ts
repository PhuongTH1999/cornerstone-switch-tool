// Browser side of the local AI proxy (/ai-proxy): the one on yarn dev, or App Hub Helper. The API key goes in once (POST /key) and never comes back.
import { AI_HEADER, AI_PROVIDERS, AI_PROXY_PATH, isAiProvider, type AiProvider, type ChatEvent, type KeyProvider, type WebadminSim } from './aiRules'
import type { ClaudeCodeStatus } from './claudeCode'
import { TEAM_AI_PATH, isTeamProvider, type TeamDenied, type TeamProvider, type TeamTurn } from './teamRules'
import { readToken } from '../hubApi'
import { HelperLinkError, helperLost, helperState, proxyFetch } from '../helper/link'

export class AiError extends Error {
  constructor(message: string, readonly code: string) { super(message) }
}

const NO_PROXY = 'Proxy AI trên máy trả lời không đúng. Thử lại.'
const asAiError = (err: unknown): AiError => (err instanceof HelperLinkError ? new AiError(err.message, err.code) : new AiError('Không gọi được proxy AI trên máy.', 'network'))

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await proxyFetch(`${AI_PROXY_PATH}${path}`, { ...init, headers: { [AI_HEADER]: '1', 'Content-Type': 'application/json', ...init.headers } })
  } catch (err) {
    throw asAiError(err)
  }
  const isJson = (res.headers.get('content-type') ?? '').includes('application/json')
  if (!isJson) throw new AiError(NO_PROXY, 'bad_answer')
  const body = await res.json() as { success?: boolean, message?: string, error?: string }
  if (!res.ok || body.success === false) throw new AiError(body.message ?? `Lỗi ${res.status}`, body.error ?? 'error')
  return body as T
}

export interface ProviderStatus { connected: boolean, keyTail: string, model: string, todayTurns: number, todayUsd: number, todayTokens: number }
export type AiStatus = Record<AiProvider, ProviderStatus> & { claudeCode: ClaudeCodeStatus }

const NOT_CONNECTED: ProviderStatus = { connected: false, keyTail: '', model: '', todayTurns: 0, todayUsd: 0, todayTokens: 0 }
/** Through the helper there is only Claude Code: the AIs that need a key count as not connected. */
export function readAiStatus(r: { providers: Partial<Record<AiProvider, ProviderStatus>>, claudeCode: ClaudeCodeStatus }, viaHelper: boolean): AiStatus {
  const providers = Object.fromEntries(AI_PROVIDERS.map(p => [p, (!viaHelper || p === 'claude_code') && r.providers[p] || NOT_CONNECTED])) as Record<AiProvider, ProviderStatus>
  return { ...providers, claudeCode: r.claudeCode }
}
export const fetchAiStatus = () => call<Parameters<typeof readAiStatus>[0]>('/status').then(r => readAiStatus(r, helperState().web))
export const saveApiKey = (provider: KeyProvider, key: string) => call<{ keyTail: string }>('/key', { method: 'POST', body: JSON.stringify({ provider, key }) })
export const deleteApiKey = (provider: KeyProvider) => call<unknown>(`/key?provider=${provider}`, { method: 'DELETE' })
export const answerPermission = (id: string, allow: boolean) => call<unknown>('/permission', { method: 'POST', body: JSON.stringify({ id, allow }) })
export const resetChat = (chatId: string) => call<unknown>('/reset', { method: 'POST', body: JSON.stringify({ chatId }) })

/** Sends one message and calls onEvent for each server-sent event until the turn ends. */
/**
 * page: where the person is in App Hub ("Miniapp · Log feedback"), so the AI can answer about what they see.
 * material: App Hub's own text for this question, from findMaterial.
 */
export async function streamChat(provider: AiProvider, chatId: string, text: string, shareUserText: boolean, simulate: WebadminSim | null, page: string, onEvent: (e: ChatEvent) => void, signal: AbortSignal, material = ''): Promise<void> {
  let res: Response
  try {
    res = await proxyFetch(`${AI_PROXY_PATH}/chat`, {
      method: 'POST', signal,
      headers: { [AI_HEADER]: '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, chatId, text, shareUserText, simulate, page, material }),
    })
  } catch (err) {
    if (signal.aborted) throw err
    throw asAiError(err)
  }
  const type = res.headers.get('content-type') ?? ''
  if (!type.includes('text/event-stream')) {
    const body = type.includes('application/json') ? await res.json() as { message?: string } : {}
    throw new AiError(body.message ?? NO_PROXY, 'chat_failed')
  }
  // A helper that stops mid-answer either breaks the stream or just ends it: the last event tells
  let ended = false
  let broken: unknown = null
  try {
    await readEvents(res, e => { ended = e.type === 'done' || e.type === 'error'; onEvent(e) })
  } catch (err) {
    broken = err
  }
  if (signal.aborted || (ended && !broken)) return
  const lost = await helperLost()
  if (lost) throw new AiError(lost.message, lost.code)
  if (broken) throw helperState().web ? new AiError('Câu trả lời bị ngắt giữa chừng. Thử lại.', 'network') : broken
}

/** Reads server-sent events until the stream ends. */
async function readEvents(res: Response, onEvent: (e: ChatEvent) => void): Promise<void> {
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let cut
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const chunk = buffer.slice(0, cut)
      buffer = buffer.slice(cut + 2)
      const line = chunk.split('\n').find(l => l.startsWith('data: '))
      if (!line) continue
      try { onEvent(JSON.parse(line.slice(6)) as ChatEvent) } catch { /* skip a broken event */ }
    }
  }
}

const PROVIDER_KEY = 'miniapp.ai.provider'
export const savedProvider = (): AiProvider | null => { try { const v = localStorage.getItem(PROVIDER_KEY); return isAiProvider(v) ? v : null } catch { return null } }
export const saveProvider = (p: AiProvider | null): void => { try { if (p) localStorage.setItem(PROVIDER_KEY, p); else localStorage.removeItem(PROVIDER_KEY) } catch { /* private mode */ } }

const SHARE_KEY = 'miniapp.ai.shareUserText'
export const savedShareUserText = (): boolean => { try { return localStorage.getItem(SHARE_KEY) === '1' } catch { return false } }
export const saveShareUserText = (on: boolean): void => { try { localStorage.setItem(SHARE_KEY, on ? '1' : '0') } catch { /* private mode */ } }

// ---------- Team AI (/team-ai): on the deployed site, with the team's key on the server ----------
export interface TeamStatus { allowed: boolean, reason?: TeamDenied | 'not_signed_in', providers: Array<{ id: TeamProvider, name: string, model: string }> }

function teamHeaders(): Record<string, string> {
  const token = readToken()
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
}

export async function fetchTeamStatus(): Promise<TeamStatus> {
  let res: Response
  try {
    res = await fetch(TEAM_AI_PATH, { headers: teamHeaders(), cache: 'no-store' })
  } catch {
    throw new AiError('Không gọi được AI của team. Kiểm tra mạng rồi thử lại.', 'network')
  }
  if (!(res.headers.get('content-type') ?? '').includes('application/json')) throw new AiError('Bản này chưa có AI của team.', 'unavailable')
  const body = await res.json() as TeamStatus & { success?: boolean, message?: string, error?: string }
  if (!res.ok || body.success === false) throw new AiError(body.message ?? `Lỗi ${res.status}`, body.error ?? 'error')
  return body
}

/** Sends the conversation so far (the server keeps nothing) and streams the answer. */
export async function streamTeamChat(provider: TeamProvider, messages: TeamTurn[], page: string, onEvent: (e: ChatEvent) => void, signal: AbortSignal, material = ''): Promise<void> {
  const res = await fetch(TEAM_AI_PATH, { method: 'POST', signal, cache: 'no-store', headers: teamHeaders(), body: JSON.stringify({ provider, messages, page, material }) })
  const type = res.headers.get('content-type') ?? ''
  if (!type.includes('text/event-stream')) {
    const body = type.includes('application/json') ? await res.json() as { message?: string } : {}
    throw new AiError(body.message ?? `AI của team báo lỗi ${res.status}.`, 'chat_failed')
  }
  await readEvents(res, onEvent)
}

const TEAM_PROVIDER_KEY = 'appHub.teamAi.provider'
export const savedTeamProvider = (): TeamProvider | null => { try { const v = localStorage.getItem(TEAM_PROVIDER_KEY); return isTeamProvider(v) ? v : null } catch { return null } }
export const saveTeamProvider = (p: TeamProvider): void => { try { localStorage.setItem(TEAM_PROVIDER_KEY, p) } catch { /* private mode */ } }

/** Where the panel's AI comes from on yarn dev: the team AI (default) or the person's own (a key, or Claude Code) */
export type AiSource = 'team' | 'local'
const SOURCE_KEY = 'appHub.aiPanel.source'
export const savedSource = (): AiSource => { try { return localStorage.getItem(SOURCE_KEY) === 'local' ? 'local' : 'team' } catch { return 'team' } }
export const saveSource = (s: AiSource): void => { try { localStorage.setItem(SOURCE_KEY, s) } catch { /* private mode */ } }
