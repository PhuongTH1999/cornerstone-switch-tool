// Local AI proxy: App Hub page → /ai-proxy/* → Claude API, Gemini API or MiniMax with the person's own API key,
// or their own Claude Code on this machine (server/claudeCode.ts).
// Runs only on the Vite dev/preview server on their machine, like the Webadmin proxy.
// - Keys live in the macOS Keychain (elsewhere: ~/.app-hub/<provider>-key, mode 0600). The page never gets them back.
// - The AI reads feedback through tools that call the Webadmin proxy routes on this machine; what goes to
//   the AI is masked (maskSecrets/maskDeep). Text a user wrote goes only when the person turned it on.
//   Screenshots and raw log files never go.
// - Tools that change something (login, install, switch env) wait for Cho phép in the page.
import { execFile } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import Anthropic from '@anthropic-ai/sdk'
import { withMaterial } from '../src/lib/ai/reference'
import {
  ACTION_TOOLS, AI_MODEL, TOOL_TITLE, toolBrief, AI_PROVIDERS, AI_PROXY_PATH, GEMINI_FALLBACK_MODEL, MINIMAX_BASE_URL, MINIMAX_FALLBACK_MODEL, MINIMAX_MODELS_URL, PROVIDER_INFO, pickMinimaxModel, SETUP_SENTENCE, actionText, checkAiRequest, costUsd,
  isAiProvider, isAutoId, isKeyProvider, providerName, isPassingError, retryDelayMs, isWebadminSim, simStart, type SimState, type WebadminSim, keyTail, parseProviderKey, pickGeminiModel, toolApps, toolRange, toolTeams, type AiProvider, type ChatEvent, type KeyProvider, type TerminalRefusal,
} from '../src/lib/ai/aiRules'
import { vnDay } from '../src/lib/webadmin/client'
import type { AppEntry, FeedbackDetail, FeedbackRow, ProxyError } from '../src/lib/webadmin/feedbackProxy'
import { maskDeep, maskSecrets } from '../src/lib/feedbackLog/mask'
import { parseLog } from '../src/lib/feedbackLog/parse'
import { analyzeLog } from '../src/lib/feedbackLog/analyze'
import { analyzeCornerstone } from '../src/lib/feedbackLog/cornerstone'
import { aggregateScan, multiRefGroups, type ScanLogResult } from '../src/lib/feedbackLog/refScan'
import { MCP_ROUTE } from '../src/lib/ai/claudeCode'
import { MAX_HELPER_CHATS } from '../src/lib/helper/protocol'
import { claudeCodeModel, claudeCodeStatus, claudeCodeTurn, handleMcp } from './claudeCode'
import { keep } from './children'
import { runWebadmin, setWebadminEnv, webadminRoute, webadminStatus } from './webadminProxy'

// ---------- the keys ----------
const ACCOUNT = 'api-key'
const DIR = join(homedir(), '.app-hub')
const onMac = process.platform === 'darwin'
const service = (p: KeyProvider) => `app-hub-${p}`
const keyFile = (p: KeyProvider) => join(DIR, `${p}-key`)

const run = (bin: string, args: string[], timeout = 15_000) => new Promise<{ ok: boolean, stdout: string }>(resolve => {
  execFile(bin, args, { timeout }, (error, stdout) => resolve({ ok: !error, stdout: String(stdout ?? '') }))
})

const cachedKeys = new Map<KeyProvider, string | null>()
async function readKey(p: KeyProvider): Promise<string | null> {
  if (cachedKeys.has(p)) return cachedKeys.get(p) ?? null
  let key: string | null
  if (onMac) {
    const r = await run('security', ['find-generic-password', '-s', service(p), '-a', ACCOUNT, '-w'])
    key = r.ok ? parseProviderKey(p, r.stdout) : null
  } else {
    key = parseProviderKey(p, await readFile(keyFile(p), 'utf8').catch(() => ''))
  }
  cachedKeys.set(p, key)
  return key
}
async function saveKey(p: KeyProvider, key: string): Promise<boolean> {
  if (onMac) {
    // -U updates an existing item. The key is an argv entry for a moment (local machine only).
    const r = await run('security', ['add-generic-password', '-U', '-s', service(p), '-a', ACCOUNT, '-l', `App Hub · ${PROVIDER_INFO[p].name} API key`, '-w', key])
    if (!r.ok) return false
  } else {
    await mkdir(DIR, { recursive: true, mode: 0o700 })
    await writeFile(keyFile(p), key, { mode: 0o600 })
  }
  cachedKeys.set(p, key)
  return true
}
async function deleteKey(p: KeyProvider): Promise<void> {
  if (onMac) await run('security', ['delete-generic-password', '-s', service(p), '-a', ACCOUNT])
  else await rm(keyFile(p), { force: true })
  cachedKeys.set(p, null)
  if (p === 'gemini') geminiModel = null
  if (p === 'minimax') minimaxModel = null
  for (const [id, chat] of chats) if (chat.provider === p) chats.delete(id)
}

// ---------- today's usage (estimate) ----------
interface DayUsage { day: string, turns: number, usd: number, tokens: number }
const usageFile = (p: AiProvider) => join(DIR, `ai-usage-${p}.json`)
async function readUsage(p: AiProvider): Promise<DayUsage> {
  const today = vnDay(Date.now())
  try {
    const u = JSON.parse(await readFile(usageFile(p), 'utf8')) as DayUsage
    if (u.day === today && Number.isFinite(u.turns) && Number.isFinite(u.usd)) return { ...u, tokens: Number(u.tokens) || 0 }
  } catch { /* none yet */ }
  return { day: today, turns: 0, usd: 0, tokens: 0 }
}
async function addUsage(p: AiProvider, usd: number, tokens: number): Promise<DayUsage> {
  const u = await readUsage(p)
  const next = { day: u.day, turns: u.turns + 1, usd: u.usd + usd, tokens: u.tokens + tokens }
  await mkdir(DIR, { recursive: true, mode: 0o700 })
  await writeFile(usageFile(p), JSON.stringify(next), { mode: 0o600 }).catch(() => undefined)
  return next
}

// ---------- Gemini over REST (no SDK: a few plain calls) ----------
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta'
class GeminiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}
async function gemini<T>(key: string, path: string, init: { method?: string, body?: unknown, signal?: AbortSignal } = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${GEMINI_BASE}${path}`, {
      method: init.method ?? 'GET', signal: init.signal,
      headers: { 'x-goog-api-key': key, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
    })
  } catch (err) {
    if (init.signal?.aborted) throw err
    throw new GeminiError(0, 'network', 'Không gọi được Gemini (mạng?).')
  }
  const body = await res.json().catch(() => ({})) as { error?: { message?: string, status?: string } }
  if (!res.ok) throw new GeminiError(res.status, body.error?.status ?? '', body.error?.message ?? `Lỗi ${res.status}`)
  return body as T
}
let geminiModel: string | null = null

// ---------- MiniMax (Claude Messages API at MiniMax's address) ----------
let minimaxModel: string | null = null
/** The newest MiniMax model this key lists; null status = the list itself said the key is refused. */
async function listMinimaxModels(key: string): Promise<{ status: number, ids: string[] }> {
  try {
    const res = await fetch(MINIMAX_MODELS_URL, { headers: { Authorization: `Bearer ${key}` } })
    if (!res.ok) return { status: res.status, ids: [] }
    const body = await res.json().catch(() => ({})) as { data?: Array<{ id?: string }> }
    return { status: 200, ids: (body.data ?? []).map(m => m.id ?? '').filter(Boolean) }
  } catch {
    return { status: 0, ids: [] }
  }
}
async function currentMinimaxModel(key: string): Promise<string> {
  if (minimaxModel) return minimaxModel
  const list = await listMinimaxModels(key)
  if (list.status !== 200) return MINIMAX_FALLBACK_MODEL
  minimaxModel = pickMinimaxModel(list.ids)
  return minimaxModel
}
/** Thinking options sent to Gemini; switched off for a model that refuses them (HTTP 400). */
let geminiThinkingOk = true

interface StreamResult { parts: GeminiPart[], finishReason: string, blockReason: string, tokens: number }

/** Same parts in order, but neighbouring plain text pieces (or plain thought pieces) joined into one. */
function mergePart(parts: GeminiPart[], part: GeminiPart): void {
  const plain = (pt: GeminiPart) => Object.keys(pt).every(k => k === 'text' || k === 'thought')
  const last = parts[parts.length - 1]
  if (last && typeof last.text === 'string' && typeof part.text === 'string' && plain(last) && plain(part) && !!last.thought === !!part.thought) last.text += part.text
  else parts.push({ ...part })
}

/** One streamed generateContent call (SSE). Text and thought pieces reach onPart as they arrive. */
async function geminiStream(key: string, model: string, body: unknown, signal: AbortSignal, onPart: (part: GeminiPart) => void): Promise<StreamResult> {
  let res: Response
  try {
    res = await fetch(`${GEMINI_BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
      method: 'POST', signal, headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
  } catch (err) {
    if (signal.aborted) throw err
    throw new GeminiError(0, 'network', 'Không gọi được Gemini (mạng?).')
  }
  if (!res.ok || !res.body) {
    const e = await res.json().catch(() => ({})) as { error?: { message?: string, status?: string } } | Array<{ error?: { message?: string, status?: string } }>
    const err = Array.isArray(e) ? e[0]?.error : e.error
    throw new GeminiError(res.status, err?.status ?? '', err?.message ?? `Lỗi ${res.status}`)
  }
  const out: StreamResult = { parts: [], finishReason: '', blockReason: '', tokens: 0 }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const handle = (line: string) => {
    if (!line.startsWith('data:')) return
    let chunk: GeminiResponse
    try { chunk = JSON.parse(line.slice(5).trim()) as GeminiResponse } catch { return }
    const cand = chunk.candidates?.[0]
    for (const part of cand?.content?.parts ?? []) { mergePart(out.parts, part); onPart(part) }
    if (cand?.finishReason) out.finishReason = cand.finishReason
    if (chunk.promptFeedback?.blockReason) out.blockReason = chunk.promptFeedback.blockReason
    if (chunk.usageMetadata?.totalTokenCount) out.tokens = chunk.usageMetadata.totalTokenCount
  }
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let cut
    while ((cut = buffer.indexOf('\n')) >= 0) {
      handle(buffer.slice(0, cut).replace(/\r$/, ''))
      buffer = buffer.slice(cut + 1)
    }
  }
  handle(buffer)
  return out
}
async function currentGeminiModel(key: string): Promise<string> {
  if (geminiModel) return geminiModel
  try {
    const list = await gemini<{ models?: Array<{ name?: string, supportedGenerationMethods?: string[] }> }>(key, '/models?pageSize=200')
    geminiModel = pickGeminiModel(list.models ?? [])
  } catch {
    return GEMINI_FALLBACK_MODEL
  }
  return geminiModel
}

// ---------- tools ----------
const RANGE_PROPS = {
  env: { type: 'string', enum: ['production', 'staging', 'uat'], description: 'Môi trường Webadmin, mặc định production.' },
  range: { type: 'string', enum: ['today', 'yesterday', '7d'], description: 'Khoảng thời gian nhanh. Bỏ qua khi dùng from_day/to_day.' },
  from_day: { type: 'string', description: 'Ngày bắt đầu YYYY-MM-DD (giờ Việt Nam), dùng cùng to_day, tối đa 31 ngày.' },
  to_day: { type: 'string', description: 'Ngày kết thúc YYYY-MM-DD.' },
} as const

interface ToolDef { name: string, description: string, input_schema: Record<string, unknown> }

const TOOLS: ToolDef[] = [
  {
    name: 'webadmin_status', description: 'Trạng thái Webadmin CLI trên máy này: đã cài chưa, đã đăng nhập chưa, môi trường, phiên hết hạn chưa. Gọi trước khi thiết lập hoặc khi công cụ khác báo lỗi đăng nhập.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'find_apps', description: 'Tìm mini app theo tên, appId hoặc team trong Super App (trả key, tên, team). Dùng để đổi tên người dùng nói thành key cho các công cụ khác. Không có query thì trả các team của người dùng.',
    input_schema: { type: 'object', properties: { query: { type: 'string' } } },
  },
  {
    name: 'feedback_stats', description: 'Đếm feedback trong khoảng thời gian: tổng, số người dùng viết, số lỗi tự gửi, nhóm lỗi nhiều nhất, mini app nhiều feedback nhất. Lọc theo cell team (key team).',
    input_schema: { type: 'object', properties: { ...RANGE_PROPS, teams: { type: 'array', items: { type: 'string' } } } },
  },
  {
    name: 'feedback_list', description: 'Danh sách feedback mới nhất trước: giờ, autoId, mini app, feature, hệ điều hành, nguồn. Nội dung người dùng viết chỉ có khi người dùng App Hub đã bật chia sẻ (đã che thông tin nhạy cảm).',
    input_schema: {
      type: 'object', properties: {
        ...RANGE_PROPS,
        apps: { type: 'array', items: { type: 'string' }, description: 'Key mini app (vd travel, platform), tối đa 20.' },
        teams: { type: 'array', items: { type: 'string' } },
        kind: { type: 'string', enum: ['user', 'auto'], description: 'user = người dùng viết, auto = lỗi app tự gửi.' },
        search: { type: 'string', description: 'Tìm trong nội dung, autoId, feature code.' },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: 'analyze_feedback', description: 'Tóm tắt một feedback từ file log của nó: thiết bị, các màn hình cuối trước khi góp ý, vấn đề tool phát hiện, mini app đã mở, Cornerstone (màn nào gắn block của 2+ refID). Đã che thông tin nhạy cảm, không có log thô.',
    input_schema: { type: 'object', properties: { autoId: { type: 'string' }, env: RANGE_PROPS.env }, required: ['autoId'] },
  },
  {
    name: 'scan_multi_ref', description: 'Quét log feedback của các mini app đã chọn, tìm chỗ một màn hình hoặc một lần bấm gắn block của 2+ refID. Mỗi log mất khoảng 2 giây; tối đa 60 log mỗi lần.',
    input_schema: { type: 'object', properties: { ...RANGE_PROPS, apps: { type: 'array', items: { type: 'string' }, description: 'Key mini app, tối đa 10.' } }, required: ['apps'] },
  },
  {
    name: 'install_webadmin_cli', description: 'Cài Webadmin CLI (npm i -g @momo-platform/webadmin-cli, kho Nexus MoMo). Người dùng phải bấm Cho phép.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'webadmin_login', description: 'Chạy webadmin login: mở trình duyệt tới trang SSO MoMo để người dùng tự đăng nhập, chờ tối đa 3 phút. Người dùng phải bấm Cho phép.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'webadmin_set_env', description: 'Đổi môi trường của Webadmin CLI. Người dùng phải bấm Cho phép.',
    input_schema: { type: 'object', properties: { env: RANGE_PROPS.env }, required: ['env'] },
  },
]
const CLAUDE_TOOLS = TOOLS.map(t => ({ ...t, eager_input_streaming: true }) as Anthropic.Beta.BetaTool)
const GEMINI_TOOLS = [{ functionDeclarations: TOOLS.map(t => ({ name: t.name, description: t.description, parametersJsonSchema: t.input_schema })) }]

const SYSTEM = `Bạn là trợ lý AI trong App Hub, công cụ nội bộ của MoMo. Người đang chat là nhân viên MoMo, thường thuộc một team làm mini app trong Super App. Bạn giúp họ hai việc: trả lời về App Hub và các tính năng của nó (Cornerstone, SDUI, profiling Android và iOS, Dev setup…), và đọc feedback người dùng gửi về mini app, qua Webadmin.
Công cụ chỉ dùng cho feedback, log và Webadmin. Câu hỏi về cách dùng App Hub thì không gọi công cụ.
Bạn nằm trong một khung chat mở được ở mọi trang của App Hub. Đầu mỗi tin có thể có [Đang xem trang: …]: đó là trang người dùng đang mở, dùng khi câu hỏi nói "trang này", "ở đây"; đừng nhắc lại dòng này. Không tự giới thiệu, không nói mình thuộc team nào. Lời chào thì đáp một câu ngắn và gợi ý 2–3 việc có thể hỏi. Câu hỏi thì trả lời thẳng.
"Team của tôi" là các cell team người dùng thuộc về: gọi find_apps không có query để biết.
Trả lời tiếng Việt, câu ngắn, rõ. Dùng bảng nhỏ khi so sánh. Nêu autoId khi nhắc tới một feedback.
Công cụ chạy trên máy của người dùng, bằng đăng nhập Webadmin của họ. Dữ liệu đã che thông tin nhạy cảm; đừng cố đoán phần bị che.
Khi người dùng nói tên mini app hoặc team, dùng find_apps để lấy key trước.
Khi được nhờ "${SETUP_SENTENCE}" hoặc khi công cụ báo chưa cài / chưa đăng nhập, làm lần lượt:
1. webadmin_status.
2. Chưa cài: install_webadmin_cli, rồi webadmin_status lại.
3. Chưa đăng nhập hoặc phiên hết hạn: báo người dùng sắp mở trang SSO, rồi webadmin_login.
4. Môi trường không phải production: hỏi người dùng có muốn đổi không, đồng ý mới webadmin_set_env.
5. Thử feedback_stats hôm nay và báo kết quả ngắn gọn.
Nếu người dùng từ chối một bước, dừng và nói họ có thể tự chạy lệnh đó trong terminal.`

/** Runs one Webadmin proxy route; an error body becomes a thrown message for the tool result. */
async function route<T>(path: string, params: Record<string, string>): Promise<T> {
  const r = await webadminRoute(path, new URLSearchParams(params))
  const body = r.body as { success?: boolean, message?: string }
  if (r.status !== 200 || body.success === false) throw new Error(body.message ?? `Lỗi ${r.status}`)
  return r.body as T
}

const today = () => vnDay(Date.now())

const WEBADMIN_CLI = '@momo-platform/webadmin-cli'
// https: over plain http anyone on the network could answer with a package of their own
export const WEBADMIN_INSTALL_ARGS = ['install', '-g', WEBADMIN_CLI, '--@momo-platform:registry=https://artifacts.mservice.com.vn/repository/momo-app/']
const actionCommand = (tool: string, env: string): string =>
  (tool === 'install_webadmin_cli' ? `npm ${WEBADMIN_INSTALL_ARGS.join(' ')}` : tool === 'webadmin_login' ? 'webadmin login' : `webadmin env set ${env}`)

interface ToolContext { sim: SimState | null, shareUserText: boolean, emit: (e: ChatEvent) => void, /** command: what really runs, for the terminal; null when nothing does. */ ask: (title: string, detail: string, command: string | null) => Promise<boolean> }

async function runTool(name: string, input: Record<string, unknown>, ctx: ToolContext, progress: (text: string) => void = () => undefined): Promise<{ content: string, summary: string }> {
  const json = (value: unknown) => JSON.stringify(maskDeep(value))
  const sim = ctx.sim
  if (sim && name === 'webadmin_status') {
    const s = { ...sim, simulated: 'Chế độ giả lập để thử: trạng thái này không phải thật.' }
    return { content: json(s), summary: `(giả lập) ${!sim.installed ? 'Chưa cài CLI' : !sim.loggedIn ? 'Chưa đăng nhập' : sim.expired ? 'Phiên hết hạn' : `Đã đăng nhập · ${sim.env}`}` }
  }
  if (sim && !ACTION_TOOLS.has(name) && (!sim.installed || !sim.loggedIn || sim.expired)) {
    throw new Error(!sim.installed ? '(giả lập) Chưa cài Webadmin CLI trên máy này.' : sim.expired ? '(giả lập) Phiên Webadmin đã hết hạn: cần webadmin login.' : '(giả lập) Chưa đăng nhập Webadmin: cần webadmin login.')
  }
  if (name === 'webadmin_status') {
    const s = await webadminStatus()
    return { content: json(s), summary: !s.installed ? 'Chưa cài CLI' : !s.loggedIn ? 'Chưa đăng nhập' : s.expired ? 'Phiên hết hạn' : `Đã đăng nhập · ${s.env}` }
  }
  if (name === 'find_apps') {
    const q = typeof input.query === 'string' ? input.query.trim().toLowerCase().slice(0, 60) : ''
    const all = await route<{ teams: Array<{ key: string, name: string }>, apps: AppEntry[] }>('/apps', { env: 'production' })
    if (!q) return { content: json({ myTeams: all.teams.map(t => ({ key: t.key, name: t.name })) }), summary: `${all.teams.length} team của bạn` }
    const hits = all.apps.filter(a => a.key.includes(q) || a.name.toLowerCase().includes(q) || (a.team ?? '').includes(q)).slice(0, 25)
    return { content: json({ apps: hits.map(a => ({ key: a.key, name: a.name, team: a.team })) }), summary: `${hits.length} app khớp` }
  }
  if (name === 'feedback_stats') {
    const r = toolRange(input, today())
    if (typeof r === 'string') throw new Error(r)
    const teams = toolTeams(input.teams)
    if (!teams) throw new Error('teams không hợp lệ.')
    const s = await route<Record<string, unknown> & { total: number }>('/stats', { env: r.env, from: String(r.from), to: String(r.to), teams: teams.join(',') })
    const { success: _s, ...rest } = s
    return { content: json({ range: r.label, ...rest }), summary: `${s.total} feedback ${r.label}` }
  }
  if (name === 'feedback_list') {
    const r = toolRange(input, today())
    if (typeof r === 'string') throw new Error(r)
    const apps = toolApps(input.apps, 20)
    const teams = toolTeams(input.teams)
    if (!apps || !teams) throw new Error('apps hoặc teams không hợp lệ.')
    const limit = Math.min(50, Math.max(1, Number(input.limit) || 20))
    const kind = input.kind === 'user' || input.kind === 'auto' ? input.kind : ''
    const search = typeof input.search === 'string' ? input.search.slice(0, 100) : ''
    const list = await route<{ total: number, rows: FeedbackRow[], partial?: boolean }>('/feedback', {
      env: r.env, from: String(r.from), to: String(r.to), page: '1', limit: String(limit), apps: apps.join(','), teams: teams.join(','), kind, search,
    })
    const rows = list.rows.map(row => ({
      time: row.time, autoId: row.autoId, app: row.miniAppId, feature: row.featureCode, os: row.deviceOs, appCode: row.appCode, source: row.source,
      text: ctx.shareUserText ? maskSecrets(row.text).text.slice(0, 400) : '(ẩn: người dùng App Hub chưa bật chia sẻ nội dung)',
    }))
    return { content: json({ range: r.label, total: list.total, partial: !!list.partial, rows }), summary: `${list.total} feedback, lấy ${rows.length}` }
  }
  if (name === 'analyze_feedback') {
    if (!isAutoId(input.autoId)) throw new Error('autoId phải là số.')
    const env = typeof input.env === 'string' ? input.env : 'production'
    const res = await route<{ detail: FeedbackDetail, text: string }>('/log', { env, autoId: input.autoId })
    const parsed = parseLog(res.text)
    const ov = analyzeLog(parsed)
    const cns = parsed.entries.length ? analyzeCornerstone(parsed, ov.appNames) : null
    const d = res.detail
    const userText = ov.feedback?.text || d.text
    const summary = {
      autoId: d.autoId, sentAt: d.time, miniApp: d.miniAppId, feature: d.featureCode, screen: d.screenId, label: d.label, source: d.source,
      errorCode: d.errorCode, errorMessage: d.errorMessage, screenshots: d.images.length,
      userText: ctx.shareUserText ? maskSecrets(userText).text.slice(0, 600) : '(ẩn: người dùng App Hub chưa bật chia sẻ nội dung)',
      device: { name: ov.device.deviceName, os: ov.device.os, app: `${ov.device.appVersion} (${ov.device.appCode})`, network: ov.device.network, memoryFreeGb: ov.device.memoryFreeGb, memoryTotalGb: ov.device.memoryTotalGb },
      log: { from: ov.startClock, to: ov.endClock, lines: ov.lineCount },
      lastScreens: ov.journey.slice(-15).map(j => ({ at: j.clock, name: j.name, app: j.appId, kind: j.type, stayMs: j.durationMs })),
      issues: ov.issues.slice(0, 15).map(i => ({ title: i.title, severity: i.severity, app: i.appName || i.appId, count: i.count, first: i.firstClock, last: i.lastClock, desc: i.desc, guess: i.inferred })),
      miniApps: ov.miniApps.slice(0, 15).map(m => ({ app: m.appId, name: m.name, build: m.build, loadMs: m.loadTimesMs.slice(0, 5), cns: m.cnsPackages })),
      cornerstone: cns ? { mountGroups: cns.mounts.length, multiRef: multiRefGroups(cns).slice(0, 10).map(g => ({ app: g.appId, refIds: g.refIds, trigger: g.trigger?.label ?? null, blocks: g.blocks.length })) } : null,
    }
    return { content: json(summary), summary: `${ov.issues.length} vấn đề · ${ov.journey.length} màn hình` }
  }
  if (name === 'scan_multi_ref') {
    const r = toolRange(input, today())
    if (typeof r === 'string') throw new Error(r)
    const apps = toolApps(input.apps, 10)
    if (!apps || !apps.length) throw new Error('apps phải có 1–10 key mini app.')
    const list = await route<{ apps: Array<{ key: string, total: number, autoIds: string[] }> }>('/scan/list', { env: r.env, from: String(r.from), to: String(r.to), apps: apps.join(',') })
    const ids = list.apps.flatMap(a => a.autoIds.slice(0, 60)).slice(0, 60)
    const results: ScanLogResult[] = []
    let failed = 0
    for (const [n, id] of ids.entries()) {
      progress(`Đang đọc log ${n + 1}/${ids.length}`)
      try { results.push(await route<ScanLogResult>('/scan/log', { env: r.env, autoId: id })) } catch { failed++ }
    }
    const agg = aggregateScan(results).map(a => ({ app: a.appKey, mounts: a.count, logs: a.logs.length, packages: a.packages, sets: a.sets.slice(0, 8).map(s => ({ refIds: s.refIds, count: s.count, logs: s.logs.length, triggers: s.triggers.slice(0, 3), sampleLog: s.logs[0] })) }))
    return {
      content: json({ range: r.label, perApp: list.apps.map(a => ({ app: a.key, feedback: a.total })), scannedLogs: results.length, failedLogs: failed, cappedAt: 60, found: agg }),
      summary: `Quét ${results.length} log · ${agg.length} app có màn gắn 2+ refID`,
    }
  }
  if (ACTION_TOOLS.has(name)) {
    const env = input.env
    if (name === 'webadmin_set_env' && env !== 'production' && env !== 'staging' && env !== 'uat') throw new Error('env không hợp lệ.')
    const text = actionText(name, input)
    if (!await ctx.ask(sim ? `(giả lập) ${text.title}` : text.title, sim ? 'Chế độ giả lập: bấm Cho phép cũng không chạy lệnh thật.' : text.detail, sim ? null : actionCommand(name, String(env)))) {
      return { content: 'Người dùng đã từ chối hoặc chưa xác nhận. Không chạy.', summary: 'Không chạy' }
    }
    if (sim) {
      // Dry run: only the pretend state moves on
      if (name === 'install_webadmin_cli') sim.installed = true
      else if (name === 'webadmin_login') Object.assign(sim, { loggedIn: true, expired: false })
      else sim.env = env as SimState['env']
      ctx.emit({ type: 'sim', state: { ...sim } })
      return { content: json({ ok: true, simulated: true, output: '(giả lập) Xong. Không có lệnh thật nào chạy.' }), summary: '(giả lập) Xong' }
    }
    let out
    if (name === 'install_webadmin_cli') {
      const r = await new Promise<{ ok: boolean, out: string }>(resolve => {
        keep(execFile('npm', WEBADMIN_INSTALL_ARGS, { timeout: 300_000, maxBuffer: 4 * 1024 * 1024 },
          (error, stdout, stderr) => resolve({ ok: !error, out: `${stdout}\n${stderr}`.trim().slice(-800) })))
      })
      return { content: json({ ok: r.ok, output: r.out }), summary: r.ok ? 'Đã cài' : /E401|E403|authenticate/i.test(r.out) ? 'Cài lỗi: npm trên máy chưa đăng nhập kho của MoMo' : 'Cài lỗi' }
    }
    if (name === 'webadmin_login') out = await runWebadmin(['login'], 180_000)
    else out = await setWebadminEnv(env as SimState['env'])
    const ok = !out.missing && !/✖|error/i.test(out.stderr)
    return { content: json({ ok, missing: out.missing, output: `${out.stdout}\n${out.stderr}`.trim().slice(-800) }), summary: ok ? 'Xong' : 'Có lỗi' }
  }
  throw new Error(`Không có công cụ ${name}.`)
}

const toolLabel = (name: string, input: Record<string, unknown>): string => {
  const bits = ['range', 'from_day', 'to_day', 'apps', 'teams', 'autoId', 'query', 'kind', 'env'].filter(k => input[k] !== undefined && input[k] !== '')
    .map(k => `${k}: ${Array.isArray(input[k]) ? (input[k] as unknown[]).join(', ') : String(input[k])}`)
  return bits.length ? `${name}(${bits.join(' · ')})` : name
}

// ---------- the chat ----------
interface GeminiPart { text?: string, thought?: boolean, functionCall?: { name: string, args?: Record<string, unknown>, id?: string }, [k: string]: unknown }
interface GeminiContent { role: 'user' | 'model', parts: GeminiPart[] }
interface Chat { simMode: WebadminSim | null, sim: SimState | null, provider: AiProvider, claude: Anthropic.Beta.BetaMessageParam[], gemini: GeminiContent[], minimax: Anthropic.MessageParam[], /** Claude Code keeps the history itself; this is its id. */ cliSession: string | null, busy: boolean }
const chats = new Map<string, Chat>()
const pending = new Map<string, (allowed: boolean) => void>()
const MAX_CHATS = 20
const MAX_TOOL_ROUNDS = 12

/** Runs one tool call and reports it to the page; the result goes back to the AI either way. */
async function callTool(name: string, rawInput: unknown, id: string, ctx: ToolContext): Promise<{ ok: boolean, content: string }> {
  const input = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>
  const title = TOOL_TITLE[name] ?? name
  ctx.emit({ type: 'tool', id, name, label: toolLabel(name, input), title, brief: toolBrief(input) })
  ctx.emit({ type: 'status', text: `Đang chạy: ${title}` })
  try {
    const r = await runTool(name, input, ctx, text => ctx.emit({ type: 'tool_progress', id, text }))
    ctx.emit({ type: 'tool_done', id, ok: true, summary: r.summary })
    return { ok: true, content: r.content }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi công cụ.'
    ctx.emit({ type: 'tool_done', id, ok: false, summary: msg })
    return { ok: false, content: msg }
  }
}

interface TurnCost { usd: number, tokens: number }

async function claudeTurn(key: string, chat: Chat, text: string, system: string, ctx: ToolContext, signal: AbortSignal, cost: TurnCost): Promise<void> {
  const client = new Anthropic({ apiKey: key })
  const before = chat.claude.length
  chat.claude.push({ role: 'user', content: text })
  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      ctx.emit({ type: 'status', text: round ? 'Đang đọc kết quả, nghĩ bước tiếp' : 'Đang chờ Claude trả lời' })
      const stream = client.beta.messages.stream({
        model: AI_MODEL, max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
        output_config: { effort: 'medium' }, cache_control: { type: 'ephemeral' },
        thinking: { type: 'adaptive', display: 'summarized' },
        system, tools: CLAUDE_TOOLS, messages: chat.claude,
      }, { signal })
      stream.on('thinking', delta => ctx.emit({ type: 'thinking', text: delta }))
      stream.on('text', delta => ctx.emit({ type: 'text', text: delta }))
      const message = await stream.finalMessage()
      cost.usd += costUsd(message.usage)
      cost.tokens += (message.usage.input_tokens ?? 0) + (message.usage.output_tokens ?? 0)
      if (message.stop_reason === 'refusal') { ctx.emit({ type: 'error', message: 'Claude từ chối yêu cầu này.' }); break }
      chat.claude.push({ role: 'assistant', content: message.content })
      if (message.stop_reason === 'pause_turn') continue
      const uses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use')
      if (!uses.length) break
      if (message.stop_reason === 'max_tokens') { ctx.emit({ type: 'error', message: 'Câu trả lời quá dài, bị cắt.' }); break }
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = []
      for (const use of uses) {
        const r = await callTool(use.name, use.input, use.id, ctx)
        results.push({ type: 'tool_result', tool_use_id: use.id, content: r.content, ...(r.ok ? {} : { is_error: true }) })
      }
      chat.claude.push({ role: 'user', content: results })
    }
  } catch (err) {
    // Drop this turn so the history stays valid for the next one
    chat.claude.length = before
    if (signal.aborted) return
    const api = err instanceof Anthropic.APIError ? err : null
    const head = err instanceof Anthropic.AuthenticationError ? 'API key không còn dùng được. Đổi key ở trang Kết nối AI.'
      : err instanceof Anthropic.PermissionDeniedError ? 'Key không có quyền gọi model này.'
        : err instanceof Anthropic.RateLimitError ? 'Claude từ chối vì vượt giới hạn của tài khoản Console (429).'
          : err instanceof Anthropic.BadRequestError && /credit|billing/i.test(api?.apiMessage ?? '') ? 'Tài khoản Console hết tiền: nạp thêm ở Billing.'
            : api ? `Claude báo lỗi ${api.status ?? ''}.`
              : 'Không gọi được Claude (mạng?).'
    // Claude's own words say which limit (tokens/minute, workspace limit, spend limit…); they carry no key
    const said = api?.apiMessage ? ` Claude nói: "${api.apiMessage.slice(0, 300)}"` : ''
    const retry = api?.headers?.get('retry-after')
    const ref = api?.requestID ? ` (request ${api.requestID})` : ''
    console.warn(`[ai-proxy] claude ${api?.status ?? 'network'} ${api?.errorCode ?? api?.type ?? ''} ${api?.apiMessage ?? (err instanceof Error ? err.message : '')}${ref}`)
    ctx.emit({ type: 'error', message: `${head}${said}${retry ? ` Thử lại sau ${retry} giây.` : ''}${ref}`, retry: !api || err instanceof Anthropic.APIConnectionError || isPassingError(api.status) })
  }
}

/** MiniMax: the same loop as Claude over the plain Messages API, without Claude-only options (fallbacks, effort, cache). */
async function minimaxTurn(key: string, chat: Chat, text: string, system: string, ctx: ToolContext, signal: AbortSignal, cost: TurnCost): Promise<void> {
  const client = new Anthropic({ apiKey: key, baseURL: MINIMAX_BASE_URL })
  const before = chat.minimax.length
  chat.minimax.push({ role: 'user', content: text })
  try {
    const model = await currentMinimaxModel(key)
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      ctx.emit({ type: 'status', text: round ? 'Đang đọc kết quả, nghĩ bước tiếp' : 'Đang chờ MiniMax trả lời' })
      const started = Date.now()
      const stream = client.messages.stream({ model, max_tokens: 8000, system, tools: TOOLS as Anthropic.Tool[], messages: chat.minimax }, { signal })
      stream.on('thinking', delta => ctx.emit({ type: 'thinking', text: delta }))
      stream.on('text', delta => ctx.emit({ type: 'text', text: delta }))
      const message = await stream.finalMessage()
      console.info(`[ai-proxy] minimax ${model} round ${round + 1}: ${((Date.now() - started) / 1000).toFixed(1)}s, stop ${message.stop_reason}`)
      cost.tokens += (message.usage?.input_tokens ?? 0) + (message.usage?.output_tokens ?? 0)
      // Thinking blocks go back unchanged: MiniMax's interleaved thinking needs them in the next request
      chat.minimax.push({ role: 'assistant', content: message.content })
      const uses = message.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
      if (!uses.length) {
        if (message.stop_reason === 'max_tokens') ctx.emit({ type: 'error', message: 'Câu trả lời quá dài, bị cắt.' })
        break
      }
      if (message.stop_reason === 'max_tokens') { ctx.emit({ type: 'error', message: 'Câu trả lời quá dài, bị cắt.' }); break }
      const results: Anthropic.ToolResultBlockParam[] = []
      for (const use of uses) {
        const r = await callTool(use.name, use.input, use.id, ctx)
        results.push({ type: 'tool_result', tool_use_id: use.id, content: r.content, ...(r.ok ? {} : { is_error: true }) })
      }
      chat.minimax.push({ role: 'user', content: results })
    }
  } catch (err) {
    chat.minimax.length = before
    if (signal.aborted) return
    const api = err instanceof Anthropic.APIError ? err : null
    const head = err instanceof Anthropic.AuthenticationError ? 'Key MiniMax không còn dùng được. Đổi key ở trang Kết nối AI.'
      : err instanceof Anthropic.RateLimitError ? 'MiniMax báo vượt giới hạn (429).'
        : api?.status === 402 || /balance|insufficient|quota/i.test(api?.apiMessage ?? '') ? 'Tài khoản MiniMax hết số dư hoặc hết hạn mức.'
          : api ? `MiniMax báo lỗi ${api.status ?? ''}.`
            : 'Không gọi được MiniMax (mạng?).'
    const said = api?.apiMessage ? ` MiniMax nói: "${api.apiMessage.slice(0, 300)}"` : api && !api.apiMessage ? ` (${api.message.slice(0, 200)})` : ''
    console.warn(`[ai-proxy] minimax ${api?.status ?? 'network'} ${api?.apiMessage ?? (err instanceof Error ? err.message : '')}`)
    ctx.emit({ type: 'error', message: `${head}${said}`, retry: !api || err instanceof Anthropic.APIConnectionError || isPassingError(api.status) })
  }
}

interface GeminiResponse {
  candidates?: Array<{ content?: GeminiContent, finishReason?: string }>
  promptFeedback?: { blockReason?: string }
  usageMetadata?: { totalTokenCount?: number }
}

const GEMINI_STOPS: Record<string, string> = {
  MAX_TOKENS: 'Câu trả lời quá dài, bị cắt.',
  SAFETY: 'Gemini chặn câu trả lời vì bộ lọc an toàn.',
  PROHIBITED_CONTENT: 'Gemini chặn câu trả lời vì bộ lọc an toàn.',
  RECITATION: 'Gemini dừng vì câu trả lời trùng nội dung có bản quyền.',
  MALFORMED_FUNCTION_CALL: 'Gemini gọi công cụ sai dạng. Thử hỏi lại.',
}

async function geminiTurn(key: string, chat: Chat, text: string, system: string, ctx: ToolContext, signal: AbortSignal, cost: TurnCost): Promise<void> {
  const before = chat.gemini.length
  chat.gemini.push({ role: 'user', parts: [{ text }] })
  try {
    const model = await currentGeminiModel(key)
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      ctx.emit({ type: 'status', text: round ? 'Đang đọc kết quả, nghĩ bước tiếp' : 'Đang chờ Gemini trả lời' })
      const started = Date.now()
      const onPart = (pt: GeminiPart) => {
        if (typeof pt.text !== 'string' || !pt.text) return
        ctx.emit(pt.thought ? { type: 'thinking', text: pt.text } : { type: 'text', text: pt.text })
      }
      const ask = (thinking: boolean) => geminiStream(key, model, {
        systemInstruction: { parts: [{ text: system }] }, contents: chat.gemini, tools: GEMINI_TOOLS,
        // Low thinking answers faster; thought summaries give the page a title for what Gemini is doing.
        // A model that refuses these options runs without them.
        ...(thinking ? { generationConfig: { thinkingConfig: { thinkingLevel: 'low', includeThoughts: true } } } : {}),
      }, signal, onPart)
      let res: StreamResult | null = null
      for (let attempt = 0; !res; attempt++) {
        try {
          res = await ask(geminiThinkingOk)
        } catch (err) {
          if (geminiThinkingOk && err instanceof GeminiError && err.status === 400 && /thinking|thought/i.test(err.message)) {
            geminiThinkingOk = false
            console.warn(`[ai-proxy] gemini: thinking options refused (${err.message.slice(0, 120)}), running without them`)
            continue
          }
          // Busy (503) or a passing server error: wait a little and try again, twice. The request failed before any
          // answer streamed, so nothing shows twice. Rate limits (429) are left to the person: waiting seconds rarely helps.
          if (!(err instanceof GeminiError) || err.status === 429 || !isPassingError(err.status) || attempt >= 2) throw err
          console.warn(`[ai-proxy] gemini ${err.status}, retry ${attempt + 1}/2`)
          ctx.emit({ type: 'status', text: `Gemini đang quá tải, thử lại lần ${attempt + 1}/2` })
          await new Promise<void>(resolve => {
            const timer = setTimeout(resolve, retryDelayMs(attempt + 1))
            signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
          })
          if (signal.aborted) throw err
        }
      }
      console.info(`[ai-proxy] gemini ${model} round ${round + 1}: ${((Date.now() - started) / 1000).toFixed(1)}s, ${res.tokens} tokens`)
      cost.tokens += res.tokens
      if (!res.parts.length && res.blockReason) { ctx.emit({ type: 'error', message: `Gemini chặn câu hỏi (${res.blockReason}).` }); break }
      const parts = res.parts
      const cand = { finishReason: res.finishReason }
      // Keep the model's parts as sent (joined text only): they can carry thought signatures the next request needs
      if (parts.length) chat.gemini.push({ role: 'model', parts })
      const calls = parts.filter(pt => pt.functionCall)
      if (!calls.length) {
        const stop = cand.finishReason && GEMINI_STOPS[cand.finishReason]
        if (stop) ctx.emit({ type: 'error', message: stop })
        break
      }
      const replies: GeminiPart[] = []
      for (const [n, pt] of calls.entries()) {
        const call = pt.functionCall!
        const r = await callTool(call.name, call.args, call.id ?? `g${round}-${n}`, ctx)
        let response: Record<string, unknown>
        if (!r.ok) response = { error: r.content }
        else {
          try {
            const v = JSON.parse(r.content) as unknown
            response = v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : { result: v }
          } catch { response = { result: r.content } }
        }
        replies.push({ functionResponse: { name: call.name, response, ...(call.id ? { id: call.id } : {}) } })
      }
      chat.gemini.push({ role: 'user', parts: replies })
    }
  } catch (err) {
    chat.gemini.length = before
    if (signal.aborted) return
    const g = err instanceof GeminiError ? err : null
    const head = !g ? 'Không gọi được Gemini.'
      : g.status === 0 ? g.message
        : g.status === 503 ? 'Gemini đang quá tải (503), đã tự thử lại 2 lần.'
        : g.status === 429 ? 'Gemini báo hết hạn mức (429). Key miễn phí có giới hạn số lần gọi mỗi phút và mỗi ngày.'
          : g.status === 400 && /api key/i.test(g.message) ? 'Key Gemini không còn dùng được. Đổi key ở trang Kết nối AI.'
            : g.status === 403 ? 'Key Gemini không có quyền gọi model này.'
              : `Gemini báo lỗi ${g.status}.`
    const said = g && g.status ? ` Gemini nói: "${g.message.slice(0, 300)}"` : ''
    console.warn(`[ai-proxy] gemini ${g?.status ?? '?'} ${g?.code ?? ''} ${g?.message ?? (err instanceof Error ? err.message : '')}`)
    ctx.emit({ type: 'error', message: `${head}${said}`, retry: !g || isPassingError(g.status) })
  }
}

async function chatTurn(chat: Chat, text: string, system: string, host: string, shareUserText: boolean, emit: (e: ChatEvent) => void, signal: AbortSignal, confirm: ConfirmInTerminal | null): Promise<void> {
  const p = chat.provider
  const key = p === 'claude_code' ? '' : await readKey(p) ?? ''
  if (p !== 'claude_code' && !key) return emit({ type: 'error', message: `Chưa kết nối ${providerName(p)}: thêm API key trước.` })
  const askPage = (id: string, title: string, detail: string) => new Promise<boolean>(resolve => {
    if (signal.aborted) return resolve(false)
    const timer = setTimeout(() => { pending.delete(id); resolve(false) }, 5 * 60_000)
    const done = (allowed: boolean) => { clearTimeout(timer); pending.delete(id); resolve(allowed) }
    pending.set(id, done)
    signal.addEventListener('abort', () => done(false), { once: true })
    emit({ type: 'permission', id, title, detail })
  })
  const ask = async (title: string, detail: string, command: string | null): Promise<boolean> => {
    const id = randomUUID()
    const allowed = await askPage(id, title, detail)
    if (!allowed || !confirm || !command) { emit({ type: 'permission_done', id, allowed }); return allowed }
    emit({ type: 'permission_terminal', id, command })
    emit({ type: 'status', text: 'Chờ bạn xác nhận trong Terminal' })
    const answer = await confirm(command, signal)
    emit(answer === 'yes' ? { type: 'permission_done', id, allowed: true } : { type: 'permission_done', id, allowed: false, terminal: answer })
    return answer === 'yes'
  }
  const ctx: ToolContext = { sim: chat.sim, shareUserText, emit, ask }
  const cost: TurnCost = { usd: 0, tokens: 0 }
  try {
    if (p === 'claude_code') {
      const r = await claudeCodeTurn({ text, system, host, session: chat.cliSession, emit, signal, callTool: (name, input, id) => callTool(name, input, id, ctx) })
      chat.cliSession = r.session
      cost.tokens = r.tokens
    }
    else if (p === 'claude') await claudeTurn(key, chat, text, system, ctx, signal, cost)
    else if (p === 'gemini') await geminiTurn(key, chat, text, system, ctx, signal, cost)
    else await minimaxTurn(key, chat, text, system, ctx, signal, cost)
  } finally {
    if (cost.tokens > 0) {
      const day = await addUsage(p, cost.usd, cost.tokens)
      emit({ type: 'done', costUsd: cost.usd, todayUsd: day.usd, todayTurns: day.turns, todayTokens: day.tokens })
    }
  }
}

// ---------- HTTP ----------
function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  response.end(JSON.stringify(body))
}
const sendError = (response: ServerResponse, e: ProxyError) => send(response, e.status, { success: false, error: e.error, message: e.message })

/** A question with the App Hub text that goes with it. */
const MAX_BODY = 192 * 1024
async function readBody(request: IncomingMessage): Promise<Record<string, unknown> | null> {
  let size = 0
  const parts: Buffer[] = []
  for await (const chunk of request) {
    size += (chunk as Buffer).length
    if (size > MAX_BODY) return null
    parts.push(chunk as Buffer)
  }
  try {
    const v = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null
  } catch { return null }
}

const CHAT_ID_RE = /^[a-zA-Z0-9-]{8,64}$/

const CLAUDE_CODE_ONLY: ProxyError = { status: 403, error: 'not_in_helper', message: 'App Hub Helper chỉ chạy Claude Code của bạn, không dùng API key hay AI khác.' }

export type TerminalAnswer = 'yes' | TerminalRefusal
/** Shows the command in the helper's terminal and waits for the person there. */
export type ConfirmInTerminal = (command: string, signal: AbortSignal) => Promise<TerminalAnswer>
const noTerminal: ConfirmInTerminal = () => Promise.resolve('unavailable')

/** Where App Hub Helper keeps the Claude Code conversation of each chat between runs. */
export interface Conversations { get(chatId: string): string | null, set(chatId: string, session: string | null): void }

export interface HelperMode { pages: ReadonlySet<string>, conversations?: Conversations, confirm?: ConfirmInTerminal }

/** Chats being answered now. */
let answering = 0

/**
 * One request under AI_PROXY_PATH (already cut from the URL).
 * helper: called by App Hub Helper, for these pages only and with Claude Code as the only AI. It has checked the pairing.
 */
export async function handleAi(request: IncomingMessage, response: ServerResponse, helper?: HelperMode): Promise<void> {
  const method = request.method ?? ''
  const route = new URL(request.url ?? '/', 'http://localhost').pathname.replace(/\/+$/, '') || '/'

  // Claude Code calls this one itself, never a page: no Origin, and its own pass instead of the pairing
  const mcp = route === MCP_ROUTE
  if (mcp && request.headers.origin !== undefined) return sendError(response, { status: 403, error: 'origin_not_allowed', message: 'Trang web không gọi được đường dẫn này.' })
  const blocked = checkAiRequest(method, request.headers, mcp ? undefined : helper?.pages)
  if (blocked) return sendError(response, blocked)

  if (mcp) return handleMcp(request, response, method === 'POST' ? await readBody(request) : null, TOOLS)
  if (route === '/status' && method === 'GET') {
    const providers: Record<string, unknown> = {}
    const claudeCode = await claudeCodeStatus()
    for (const p of AI_PROVIDERS) {
      // The helper does not say which keys are on this machine
      if (helper && p !== 'claude_code') continue
      if (p === 'claude_code') {
        const usage = await readUsage(p)
        providers[p] = { connected: claudeCode.installed && claudeCode.loggedIn, keyTail: '', model: claudeCodeModel(), todayTurns: usage.turns, todayUsd: 0, todayTokens: usage.tokens }
        continue
      }
      const key = await readKey(p)
      const usage = await readUsage(p)
      const model = p === 'claude' ? AI_MODEL : p === 'gemini' ? (key ? await currentGeminiModel(key) : GEMINI_FALLBACK_MODEL) : (key ? await currentMinimaxModel(key) : MINIMAX_FALLBACK_MODEL)
      providers[p] = { connected: !!key, keyTail: key ? keyTail(key) : '', model, todayTurns: usage.turns, todayUsd: usage.usd, todayTokens: usage.tokens }
    }
    return send(response, 200, { success: true, providers, claudeCode })
  }
  if (helper && route === '/key') return sendError(response, CLAUDE_CODE_ONLY)
  if (route === '/key' && method === 'POST') {
    const body = await readBody(request)
    const p = isKeyProvider(body?.provider) ? body.provider : 'claude'
    const key = parseProviderKey(p, body?.key)
    if (!key) return sendError(response, { status: 400, error: 'key_invalid', message: p === 'claude' ? 'Key không đúng dạng (sk-ant-…). Key admin không dùng được.' : `Key không đúng dạng key ${PROVIDER_INFO[p].keysSite}.` })
    if (p === 'claude') {
      try {
        // Listing models is free and proves the key works
        await new Anthropic({ apiKey: key }).models.list({ limit: 1 })
      } catch (err) {
        if (err instanceof Anthropic.AuthenticationError) return sendError(response, { status: 400, error: 'key_rejected', message: 'Claude không nhận key này. Kiểm tra lại, hoặc tạo key mới.' })
        if (err instanceof Anthropic.PermissionDeniedError) return sendError(response, { status: 400, error: 'key_forbidden', message: 'Key không có quyền gọi API.' })
        return sendError(response, { status: 502, error: 'ai_unreachable', message: 'Không kết nối được Claude để thử key. Kiểm tra mạng rồi thử lại.' })
      }
    } else if (p === 'minimax') {
      // The model list is free: it proves the key and tells which model to use. If the list is not offered,
      // one tiny question proves the key instead.
      const list = await listMinimaxModels(key)
      if (list.status === 401 || list.status === 403) return sendError(response, { status: 400, error: 'key_rejected', message: 'MiniMax không nhận key này. Kiểm tra lại, hoặc tạo key mới.' })
      if (list.status === 200) minimaxModel = pickMinimaxModel(list.ids)
      else {
        try {
          await new Anthropic({ apiKey: key, baseURL: MINIMAX_BASE_URL }).messages.create({ model: MINIMAX_FALLBACK_MODEL, max_tokens: 16, messages: [{ role: 'user', content: 'ping' }] })
          minimaxModel = MINIMAX_FALLBACK_MODEL
        } catch (err) {
          if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return sendError(response, { status: 400, error: 'key_rejected', message: 'MiniMax không nhận key này. Kiểm tra lại, hoặc tạo key mới.' })
          const api = err instanceof Anthropic.APIError ? err : null
          if (!api) return sendError(response, { status: 502, error: 'ai_unreachable', message: 'Không kết nối được MiniMax để thử key. Kiểm tra mạng rồi thử lại.' })
          return sendError(response, { status: 400, error: 'key_check_failed', message: `MiniMax báo lỗi ${api.status ?? ''} khi thử key: ${(api.apiMessage ?? api.message).slice(0, 200)}` })
        }
      }
    } else {
      try {
        // Listing models is free; it also tells which Flash model this key can use
        const list = await gemini<{ models?: Array<{ name?: string, supportedGenerationMethods?: string[] }> }>(key, '/models?pageSize=200')
        geminiModel = pickGeminiModel(list.models ?? [])
      } catch (err) {
        const g = err instanceof GeminiError ? err : null
        if (g && (g.status === 400 || g.status === 401 || g.status === 403)) return sendError(response, { status: 400, error: 'key_rejected', message: `Google không nhận key này: ${g.message.slice(0, 200)}` })
        return sendError(response, { status: 502, error: 'ai_unreachable', message: 'Không kết nối được Gemini để thử key. Kiểm tra mạng rồi thử lại.' })
      }
    }
    if (!await saveKey(p, key)) return sendError(response, { status: 500, error: 'keychain_failed', message: 'Không lưu được key vào Keychain.' })
    return send(response, 200, { success: true, keyTail: keyTail(key) })
  }
  if (route === '/key' && method === 'DELETE') {
    const q = new URL(request.url ?? '/', 'http://localhost').searchParams.get('provider')
    await deleteKey(isKeyProvider(q) ? q : 'claude')
    return send(response, 200, { success: true })
  }
  if (route === '/permission' && method === 'POST') {
    const body = await readBody(request)
    const done = typeof body?.id === 'string' ? pending.get(body.id) : undefined
    if (!done) return sendError(response, { status: 404, error: 'no_request', message: 'Yêu cầu này đã hết hạn.' })
    done(body?.allow === true)
    return send(response, 200, { success: true })
  }
  if (route === '/reset' && method === 'POST') {
    const body = await readBody(request)
    if (typeof body?.chatId === 'string') {
      chats.delete(body.chatId)
      helper?.conversations?.set(body.chatId, null)
    }
    return send(response, 200, { success: true })
  }
  if (route === '/chat' && method === 'POST') {
    const body = await readBody(request)
    if (helper && body?.provider !== 'claude_code') return sendError(response, CLAUDE_CODE_ONLY)
    const chatId = typeof body?.chatId === 'string' && CHAT_ID_RE.test(body.chatId) ? body.chatId : ''
    const asked = typeof body?.text === 'string' ? body.text.trim().slice(0, 4000) : ''
    // Where the person is in App Hub: a short label only, so it cannot carry anything else to the AI
    const page = typeof body?.page === 'string' ? body.page.replace(/[^\p{L}\p{N} ·/-]/gu, '').trim().slice(0, 80) : ''
    // Always a first line of ours: a question that starts with "/" must not be read as a Claude Code command
    const text = asked && `[Đang xem trang: ${page || 'không rõ'}]\n${asked}`
    if (!chatId || !text) return sendError(response, { status: 400, error: 'bad_request', message: 'Thiếu nội dung tin nhắn.' })
    if (helper && answering >= MAX_HELPER_CHATS && !chats.get(chatId)?.busy) return sendError(response, { status: 429, error: 'too_many_chats', message: `Claude Code đang trả lời ${MAX_HELPER_CHATS} cuộc trò chuyện cùng lúc. Đợi một cuộc xong rồi hỏi tiếp.` })
    if (!chats.has(chatId) && chats.size >= MAX_CHATS) {
      const idle = [...chats].find(([, c]) => !c.busy)
      if (idle) chats.delete(idle[0])
    }
    const provider = isAiProvider(body?.provider) ? body.provider : 'claude'
    const chat: Chat = chats.get(chatId) ?? { simMode: null, sim: null, provider, claude: [], gemini: [], minimax: [], cliSession: helper?.conversations?.get(chatId) ?? null, busy: false }
    chats.set(chatId, chat)
    // Switching AI mid-chat starts a fresh history for the new one
    if (chat.provider !== provider && !chat.busy) Object.assign(chat, { provider, claude: [], gemini: [], minimax: [], cliSession: null })
    // Debug mode: a new or changed mode starts the pretend Webadmin from its first state
    const simMode = isWebadminSim(body?.simulate) ? body.simulate : null
    if (simMode !== chat.simMode && !chat.busy) Object.assign(chat, { simMode, sim: simMode ? simStart(simMode) : null })
    if (chat.busy) return sendError(response, { status: 409, error: 'busy', message: 'AI đang trả lời tin trước, đợi xong rồi hỏi tiếp.' })
    chat.busy = true
    answering++
    response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Content-Type-Options': 'nosniff' })
    const abort = new AbortController()
    response.on('close', () => abort.abort())
    const emit = (e: ChatEvent) => { if (!response.writableEnded) response.write(`data: ${JSON.stringify(e)}\n\n`) }
    try {
      await chatTurn(chat, text, withMaterial(SYSTEM, body?.material), request.headers.host ?? '', body?.shareUserText === true, emit, abort.signal, helper ? helper.confirm ?? noTerminal : null)
    } finally {
      // Not when "Cuộc mới" was pressed meanwhile
      if (chats.get(chatId) === chat) helper?.conversations?.set(chatId, chat.cliSession)
      chat.busy = false
      answering--
      response.end()
    }
    return
  }
  return sendError(response, { status: 404, error: 'not_found', message: 'Không có đường dẫn này.' })
}

export function aiProxy(): Plugin {
  const attach = (middlewares: { use: (path: string, fn: (req: IncomingMessage, res: ServerResponse) => void) => unknown }): void => {
    middlewares.use(AI_PROXY_PATH, (req, res) => {
      handleAi(req, res).catch(() => { if (!res.headersSent) sendError(res, { status: 500, error: 'proxy_error', message: 'Lỗi proxy AI.' }); else res.end() })
    })
  }
  return {
    name: 'ai-proxy',
    configureServer(server) { attach(server.middlewares) },
    configurePreviewServer(server) { attach(server.middlewares) },
  }
}
