// Team AI for the deployed App Hub: one handler for the Vercel function (api/team-ai.ts) and the local dev server.
// It checks the caller's hub session (Manager on Miniapp), then calls the AI with the team key from the environment.
// Keys never leave the server. Only token counts are logged, never what people wrote.
// Relative imports carry .js: Vercel runs this file as Node ESM without a bundler.
import type { IncomingMessage, ServerResponse } from 'node:http'
import Anthropic from '@anthropic-ai/sdk'
import { PROD_API_URL } from '../src/config/hubUrl.js'
import {
  GEMINI_FALLBACK_MODEL, MINIMAX_BASE_URL, MINIMAX_FALLBACK_MODEL, MINIMAX_MODELS_URL, MOMO_LLM_BASE_URL, MOMO_LLM_MODEL, isPassingError, pickGeminiModel, pickMinimaxModel,
} from '../src/lib/ai/models.js'
import { withMaterial } from '../src/lib/ai/reference.js'
import {
  TEAM_KEY_ENV, TEAM_PROVIDERS, TEAM_PROVIDER_NAME, TEAM_SYSTEM, cleanHistory, cleanPage, isTeamProvider, teamAccess, type TeamDenied, type TeamProvider, type TeamTurn,
} from '../src/lib/ai/teamRules.js'

export type TeamEnv = Record<string, string | undefined>
type Req = IncomingMessage & { body?: unknown }

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta'
const MAX_BODY = 300_000
const MAX_OUTPUT_TOKENS = 4000
/** Stop before the platform's own limit (maxDuration 60 s in vercel.json) so the person gets a clear message. */
const TURN_LIMIT_MS = 55_000

class TeamAiError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  res.end(JSON.stringify(body))
}

async function readJson(req: Req): Promise<unknown> {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') return JSON.parse(req.body)
    if (Buffer.isBuffer(req.body)) return JSON.parse(req.body.toString('utf8'))
    return req.body
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > MAX_BODY) throw new TeamAiError(413, 'Cuộc trò chuyện quá dài. Bấm Cuộc trò chuyện mới.')
    chunks.push(chunk as Buffer)
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
}

// ---------- Who is asking: the hub session, checked by the hub backend (kept 60 s per token) ----------
type Access = { ok: true, email: string } | { ok: false, reason: TeamDenied | 'not_signed_in' }
const accessCache = new Map<string, { access: Access, until: number }>()

async function checkAccess(req: Req, env: TeamEnv): Promise<Access> {
  const auth = req.headers.authorization ?? ''
  if (!/^Bearer [\w.~+/=-]{10,4000}$/.test(auth)) return { ok: false, reason: 'not_signed_in' }
  const hit = accessCache.get(auth)
  if (hit && hit.until > Date.now()) return hit.access
  const base = (env.HUB_API_URL || PROD_API_URL).replace(/\/+$/, '')
  const res = await fetch(`${base}/hub/auth/me`, { headers: { Authorization: auth }, signal: AbortSignal.timeout(8000) })
  if (res.status === 401 || res.status === 403) return { ok: false, reason: 'not_signed_in' }
  if (!res.ok) throw new TeamAiError(502, 'Không kiểm tra được quyền với App Hub. Thử lại sau.')
  const access = teamAccess(await res.json())
  if (accessCache.size > 500) accessCache.clear()
  accessCache.set(auth, { access, until: Date.now() + 60_000 })
  return access
}

// ---------- Models: picked once per server start ----------
const models = new Map<TeamProvider, string>()

async function modelFor(p: TeamProvider, key: string, env: TeamEnv): Promise<string> {
  const known = models.get(p)
  if (known) return known
  let model = p === 'minimax' ? env.MINIMAX_TEAM_MODEL || MINIMAX_FALLBACK_MODEL : p === 'gemini' ? env.GEMINI_TEAM_MODEL || GEMINI_FALLBACK_MODEL : env.MOMO_LLM_MODEL || MOMO_LLM_MODEL
  try {
    if (p === 'minimax' && !env.MINIMAX_TEAM_MODEL) {
      const res = await fetch(MINIMAX_MODELS_URL, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5000) })
      if (res.ok) model = pickMinimaxModel(((await res.json()) as { data?: Array<{ id?: string }> }).data?.map(m => m.id ?? '') ?? [])
    }
    if (p === 'gemini' && !env.GEMINI_TEAM_MODEL) {
      const res = await fetch(`${GEMINI_BASE}/models?pageSize=200`, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(5000) })
      if (res.ok) model = pickGeminiModel(((await res.json()) as { models?: Array<{ name?: string, supportedGenerationMethods?: string[] }> }).models ?? [])
    }
  } catch { /* the list is only a hint: keep the default */ }
  models.set(p, model)
  return model
}

const keyOf = (p: TeamProvider, env: TeamEnv) => env[TEAM_KEY_ENV[p]]?.trim() || ''

// ---------- Streams ----------
/** The data lines of a server-sent-events body. */
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let cut
    while ((cut = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, cut).replace(/\r$/, '')
      buffer = buffer.slice(cut + 1)
      if (line.startsWith('data:')) yield line.slice(5).trim()
    }
  }
  if (buffer.startsWith('data:')) yield buffer.slice(5).trim()
}

async function failure(res: Response, who: string): Promise<TeamAiError> {
  const text = await res.text().catch(() => '')
  let said = ''
  try {
    const body = JSON.parse(text) as { error?: { message?: string } | string, message?: string, base_resp?: { status_msg?: string } }
    said = (typeof body.error === 'string' ? body.error : body.error?.message) || body.message || body.base_resp?.status_msg || ''
  } catch { said = text.slice(0, 200) }
  return new TeamAiError(res.status, `${who} báo lỗi ${res.status}.${said ? ` ${who} nói: "${said.slice(0, 300)}"` : ''}`)
}

/** The part of the chat events (ChatEvent in aiRules) the team AI sends; kept here so this file loads without the browser code. */
type TeamEvent =
  | { type: 'status' | 'thinking' | 'text', text: string }
  | { type: 'done', costUsd: number, todayUsd: number, todayTurns: number, todayTokens: number }
  | { type: 'error', message: string, retry?: boolean }
type Emit = (e: TeamEvent) => void

async function minimaxTurn(key: string, model: string, system: string, turns: TeamTurn[], emit: Emit, signal: AbortSignal): Promise<number> {
  const client = new Anthropic({ apiKey: key, baseURL: MINIMAX_BASE_URL, maxRetries: 1 })
  try {
    const stream = client.messages.stream({ model, max_tokens: MAX_OUTPUT_TOKENS, system, messages: turns.map(t => ({ role: t.role, content: t.text })) }, { signal })
    stream.on('thinking', delta => emit({ type: 'thinking', text: delta }))
    stream.on('text', delta => emit({ type: 'text', text: delta }))
    const message = await stream.finalMessage()
    return (message.usage?.input_tokens ?? 0) + (message.usage?.output_tokens ?? 0)
  } catch (err) {
    if (err instanceof Anthropic.APIError) {
      const said = err.apiMessage ? ` MiniMax nói: "${err.apiMessage.slice(0, 300)}"` : ''
      const head = err instanceof Anthropic.AuthenticationError ? 'Key MiniMax của team không còn dùng được.' : err instanceof Anthropic.RateLimitError ? 'MiniMax báo vượt giới hạn (429).' : `MiniMax báo lỗi ${err.status ?? ''}.`
      throw new TeamAiError(err.status ?? 0, `${head}${said}`)
    }
    throw err
  }
}

async function geminiTurn(key: string, model: string, system: string, turns: TeamTurn[], emit: Emit, signal: AbortSignal, thinking = true): Promise<number> {
  const res = await fetch(`${GEMINI_BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: turns.map(t => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.text }] })),
      generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS, ...(thinking ? { thinkingConfig: { thinkingLevel: 'low', includeThoughts: true } } : {}) },
    }),
    signal,
  })
  if (!res.ok) {
    const err = await failure(res, 'Gemini')
    // Older models do not take thinkingLevel: ask again without it
    if (thinking && res.status === 400 && /think/i.test(err.message)) return geminiTurn(key, model, system, turns, emit, signal, false)
    throw err
  }
  let tokens = 0
  for await (const data of sseData(res.body!)) {
    const chunk = JSON.parse(data) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string, thought?: boolean }> } }>, usageMetadata?: { totalTokenCount?: number } }
    for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
      if (part.text) emit({ type: part.thought ? 'thinking' : 'text', text: part.text })
    }
    tokens = chunk.usageMetadata?.totalTokenCount ?? tokens
  }
  return tokens
}

/** The `user` the gateway expects, as in the team's working curl; MOMO_LLM_USER changes it. */
const MOMO_LLM_DEFAULT_USER = 'momo_ot'
/** As in the team's working curl: this model is set up for 2048 output tokens. */
const MOMO_MAX_TOKENS = 2048

/** The MoMo gateway speaks the OpenAI chat API, called the way the team's working curl does; streams when it can. */
async function momoTurn(key: string, model: string, system: string, turns: TeamTurn[], emit: Emit, signal: AbortSignal, env: TeamEnv, stream = true): Promise<number> {
  const base = (env.MOMO_LLM_BASE_URL || MOMO_LLM_BASE_URL).replace(/\/+$/, '')
  const text = (t: string) => [{ type: 'text', text: t }]
  let res: Response
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        user: env.MOMO_LLM_USER || MOMO_LLM_DEFAULT_USER,
        temperature: 0.3,
        max_tokens: MOMO_MAX_TOKENS,
        repetition_penalty: 1.05,
        chat_template_kwargs: { enable_thinking: false },
        ...(stream ? { stream: true } : {}),
        messages: [{ role: 'system', content: text(system) }, ...turns.map(t => ({ role: t.role, content: text(t.text) }))],
      }),
      signal,
    })
  } catch (err) {
    if (signal.aborted) throw err
    // Most likely the address does not let this server in (network or IP allow list)
    throw new TeamAiError(0, `Không gọi được LLM nội bộ MoMo (${new URL(base).host}) từ server App Hub. Gateway có thể chỉ cho một số mạng hoặc IP gọi vào.`)
  }
  if (!res.ok) {
    const err = await failure(res, 'LLM nội bộ')
    // A gateway that does not stream: ask again for the whole answer at once
    if (stream && [400, 422, 501].includes(res.status) && /stream/i.test(err.message)) return momoTurn(key, model, system, turns, emit, signal, env, false)
    throw err
  }
  // Some gateways answer in one piece even when asked to stream
  if (!stream || !(res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    const body = await res.json() as { choices?: Array<{ message?: { content?: string, reasoning_content?: string } }>, usage?: { total_tokens?: number } }
    const message = body.choices?.[0]?.message
    if (message?.reasoning_content) emit({ type: 'thinking', text: message.reasoning_content })
    if (message?.content) emit({ type: 'text', text: message.content })
    else throw new TeamAiError(502, 'LLM nội bộ trả về câu trả lời rỗng.')
    return body.usage?.total_tokens ?? 0
  }
  let tokens = 0
  for await (const data of sseData(res.body!)) {
    if (data === '[DONE]') break
    const chunk = JSON.parse(data) as { choices?: Array<{ delta?: { content?: string, reasoning_content?: string } }>, usage?: { total_tokens?: number } }
    const delta = chunk.choices?.[0]?.delta
    if (delta?.reasoning_content) emit({ type: 'thinking', text: delta.reasoning_content })
    if (delta?.content) emit({ type: 'text', text: delta.content })
    tokens = chunk.usage?.total_tokens ?? tokens
  }
  return tokens
}

// ---------- The handler ----------
export async function handleTeamAi(req: Req, res: ServerResponse, env: TeamEnv): Promise<void> {
  try {
    const method = req.method ?? 'GET'
    if (method !== 'GET' && method !== 'POST') return json(res, 405, { success: false, error: 'method_not_allowed', message: 'Phương thức không hỗ trợ.' })
    const access = await checkAccess(req, env)
    const enabled = TEAM_PROVIDERS.filter(p => keyOf(p, env))

    if (method === 'GET') {
      if (!access.ok) return json(res, 200, { success: true, allowed: false, reason: access.reason, providers: [] })
      const providers = await Promise.all(enabled.map(async p => ({ id: p, name: TEAM_PROVIDER_NAME[p], model: await modelFor(p, keyOf(p, env), env) })))
      return json(res, 200, { success: true, allowed: true, providers })
    }

    if (!access.ok) return json(res, 403, { success: false, error: access.reason, message: access.reason === 'not_signed_in' ? 'Phiên đăng nhập App Hub đã hết. Tải lại trang để đăng nhập.' : 'AI của team chỉ dành cho người có quyền Manager ở Miniapp.' })
    const body = (await readJson(req)) as { provider?: unknown, messages?: unknown, page?: unknown, material?: unknown }
    if (!enabled.length) return json(res, 503, { success: false, error: 'not_configured', message: 'Chưa có key AI nào trên server.' })
    // Never another AI instead: each one sends the question to a different company, and the page chose the text for this one
    const provider = isTeamProvider(body.provider) && enabled.includes(body.provider) ? body.provider : null
    if (!provider) return json(res, 409, { success: false, error: 'provider_off', message: 'AI này không còn bật cho team. Tải lại trang rồi chọn AI khác.' })
    const turns = cleanHistory(body.messages)
    if (!turns) return json(res, 400, { success: false, error: 'bad_request', message: 'Thiếu nội dung tin nhắn.' })
    const system = withMaterial(TEAM_SYSTEM, body.material)
    const page = cleanPage(body.page)
    if (page) turns[turns.length - 1].text = `[Đang xem trang: ${page}]\n${turns[turns.length - 1].text}`

    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Content-Type-Options': 'nosniff', 'X-Accel-Buffering': 'no' })
    const emit: Emit = e => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(e)}\n\n`) }
    const abort = new AbortController()
    res.on('close', () => abort.abort())
    const timer = setTimeout(() => abort.abort(), TURN_LIMIT_MS)
    const started = Date.now()
    const name = TEAM_PROVIDER_NAME[provider]
    try {
      const key = keyOf(provider, env)
      const model = await modelFor(provider, key, env)
      emit({ type: 'status', text: `Đang chờ ${name} trả lời` })
      const tokens = provider === 'minimax' ? await minimaxTurn(key, model, system, turns, emit, abort.signal)
        : provider === 'gemini' ? await geminiTurn(key, model, system, turns, emit, abort.signal)
          : await momoTurn(key, model, system, turns, emit, abort.signal, env)
      console.info(`[team-ai] ${provider} ${model} ${access.email}: ${tokens} tokens, ${((Date.now() - started) / 1000).toFixed(1)}s`)
      emit({ type: 'done', costUsd: 0, todayUsd: 0, todayTurns: 0, todayTokens: tokens })
    } catch (err) {
      const timedOut = abort.signal.aborted && Date.now() - started >= TURN_LIMIT_MS - 100
      if (abort.signal.aborted && !timedOut) return
      const status = err instanceof TeamAiError ? err.status : 0
      console.warn(`[team-ai] ${provider} error ${status}: ${err instanceof Error ? err.message.slice(0, 200) : ''}`)
      emit({ type: 'error', message: timedOut ? `${name} trả lời quá lâu (hơn ${TURN_LIMIT_MS / 1000} giây). Thử hỏi ngắn hơn.` : err instanceof TeamAiError ? err.message : `Không gọi được ${name}.`, retry: timedOut || isPassingError(status) })
    } finally {
      clearTimeout(timer)
      res.end()
    }
  } catch (err) {
    if (res.headersSent) { res.end(); return }
    const status = err instanceof TeamAiError ? err.status : 500
    json(res, status, { success: false, error: 'team_ai_error', message: err instanceof TeamAiError ? err.message : 'Lỗi AI của team.' })
  }
}
