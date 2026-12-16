// Runs the person's own Claude Code (the `claude` command on this machine) for the AI chat, one process per question.
// It uses the account they signed in with in Claude Code; App Hub never touches that login.
// Claude Code reaches App Hub's tools over MCP at /ai-proxy/mcp, with a pass that only works while the question runs.
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { ACTION_TOOLS, AI_HEADER, AI_PROXY_PATH, isPassingError, type ChatEvent } from '../src/lib/ai/aiRules'
import {
  CLAUDE_LOGIN_COMMAND, MCP_ROUTE, NO_CLAUDE_CODE, claudeCodeArgs, claudeCodeEnv, mcpReply, parseClaudeAuth, parseClaudeVersion, parseCliLine, plainPrompt,
  type CliEvent, type ClaudeCodeStatus, type McpRequest, type McpToolDef,
} from '../src/lib/ai/claudeCode'
import { maskSecrets } from '../src/lib/feedbackLog/mask'
import { keep } from './children'

/** Where Claude Code runs: an empty folder, so no project's CLAUDE.md or files are around it. */
const WORK_DIR = join(homedir(), '.app-hub', 'claude-code')

/** The installer puts claude in ~/.local/bin, which is not always on the PATH yarn dev got. */
export function claudeBin(): string {
  const local = join(homedir(), '.local', 'bin', 'claude')
  return existsSync(local) ? local : 'claude'
}

const ask = (args: string[]) => new Promise<{ missing: boolean, stdout: string }>(resolve => {
  execFile(claudeBin(), args, { timeout: 15_000, env: claudeCodeEnv(process.env) as NodeJS.ProcessEnv }, (error, stdout) => {
    resolve({ missing: (error as NodeJS.ErrnoException | null)?.code === 'ENOENT', stdout: String(stdout ?? '') })
  }).stdin?.end()
})

/** Is Claude Code on this machine and signed in? */
export async function claudeCodeStatus(): Promise<ClaudeCodeStatus> {
  const [version, auth] = await Promise.all([ask(['--version']), ask(['auth', 'status'])])
  if (version.missing) return NO_CLAUDE_CODE
  return { installed: true, version: parseClaudeVersion(version.stdout), ...parseClaudeAuth(auth.stdout) }
}

let lastModel = ''
/** The model Claude Code used last; it picks its own default. */
export const claudeCodeModel = (): string => lastModel || 'model mặc định của Claude Code'

type CallTool = (name: string, input: unknown, id: string) => Promise<{ ok: boolean, content: string }>
/** Questions running now: pass → how to run a tool for that question. */
const running = new Map<string, CallTool>()

/** One MCP request from Claude Code. The caller has already checked it comes from this machine. */
export async function handleMcp(request: IncomingMessage, response: ServerResponse, body: Record<string, unknown> | null, tools: McpToolDef[]): Promise<void> {
  const json = (status: number, value?: unknown) => {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    response.end(value === undefined ? undefined : JSON.stringify(value))
  }
  const callTool = running.get(/^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1] ?? '')
  if (!callTool) return json(401, { error: 'not_running' })
  // No server-to-client stream and no session to close
  if (request.method !== 'POST') return json(405)
  if (!body) return json(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
  const m = body as McpRequest
  if (m.id === undefined) return json(202)
  const reply = mcpReply(m, tools, name => ACTION_TOOLS.has(name))
  if (reply) return json(200, reply)
  // A tool can take minutes (Cho phép, SSO, a scan): stream the answer and keep the line alive
  response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' })
  response.write(': started\n\n')
  const alive = setInterval(() => response.write(': waiting\n\n'), 15_000)
  try {
    const r = await callTool(String(m.params?.name ?? ''), m.params?.arguments, randomUUID())
    response.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: r.content }], isError: !r.ok } })}\n\n`)
  } finally {
    clearInterval(alive)
    response.end()
  }
}

export interface ClaudeCodeTurn {
  text: string
  system: string
  /** Address of this dev server as the page sees it (localhost:5173). */
  host: string
  /** Claude Code's own id of the conversation so far. */
  session: string | null
  callTool: CallTool
  emit: (e: ChatEvent) => void
  signal: AbortSignal
}

/** Asks Claude Code one question. Returns the conversation to continue from, and the tokens used. */
export async function claudeCodeTurn(t: ClaudeCodeTurn): Promise<{ session: string | null, tokens: number }> {
  const token = randomUUID()
  const failed = { session: t.session, tokens: 0 }
  t.emit({ type: 'status', text: 'Đang mở Claude Code trên máy' })
  await mkdir(WORK_DIR, { recursive: true, mode: 0o700 })
  // Asked every time: it may have been updated while this runs
  const version = parseClaudeVersion((await ask(['--version'])).stdout)
  if (t.signal.aborted) return failed
  // Only this person can open the folder; it is gone again when the answer is done
  const promptDir = await mkdtemp(join(tmpdir(), 'app-hub-prompt-'))
  // Claude Code often reads a result, then thinks again: the line under the chat says so between steps
  running.set(token, async (name, input, id) => {
    const r = await t.callTool(name, input, id)
    t.emit({ type: 'status', text: 'Đang đọc kết quả, nghĩ bước tiếp' })
    return r
  })
  let result: Extract<CliEvent, { type: 'result' }> | null = null
  let stderr = ''
  try {
    const systemFile = join(promptDir, 'system.txt')
    await writeFile(systemFile, t.system, { mode: 0o600, flag: 'wx' })
    const exit = await new Promise<{ missing: boolean, code: number | null }>(resolve => {
      const child = keep(spawn(claudeBin(), claudeCodeArgs({ systemFile, mcpUrl: `http://${t.host}${AI_PROXY_PATH}${MCP_ROUTE}`, headers: { [AI_HEADER]: '1' }, session: t.session, version }), {
        cwd: WORK_DIR, env: claudeCodeEnv(process.env, token) as NodeJS.ProcessEnv, stdio: ['pipe', 'pipe', 'pipe'], signal: t.signal,
      }))
      let buffer = ''
      const line = (text: string) => {
        const e = parseCliLine(text)
        if (!e) return
        if (e.type === 'start') {
          lastModel = e.model
          t.emit({ type: 'status', text: 'Đang chờ Claude Code trả lời' })
          if (!e.toolsReady) console.warn('[ai-proxy] claude code: App Hub tools not connected')
        } else if (e.type === 'result') result = e
        else t.emit(e)
      }
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        buffer += chunk
        let cut
        while ((cut = buffer.indexOf('\n')) >= 0) { line(buffer.slice(0, cut)); buffer = buffer.slice(cut + 1) }
      })
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-2000) })
      child.on('error', err => resolve({ missing: (err as NodeJS.ErrnoException).code === 'ENOENT', code: null }))
      child.on('close', code => { if (buffer) line(buffer); resolve({ missing: false, code }) })
      // It may quit before reading the question (not signed in): that error is reported from its output
      child.stdin.on('error', () => undefined)
      child.stdin.end(plainPrompt(t.text))
    })
    if (t.signal.aborted) return failed
    const r = result as Extract<CliEvent, { type: 'result' }> | null
    if (r?.ok) return { session: r.session || t.session, tokens: r.tokens }

    if (exit.missing) {
      t.emit({ type: 'error', message: 'Không tìm thấy Claude Code trên máy này. Cài Claude Code rồi thử lại.' })
      return failed
    }
    const said = maskSecrets((r?.message || stderr).trim()).text.slice(0, 300)
    // The words go to the person's page only: they can quote the question
    console.warn(`[ai-proxy] claude code exit ${exit.code} status ${r?.status ?? '-'}`)
    const tokens = r?.tokens ?? 0
    // The saved conversation is gone (cleaned up, or Claude Code was reset): the next try starts a new one
    if (t.session && /no conversation found/i.test(said)) {
      t.emit({ type: 'error', message: 'Claude Code không còn giữ cuộc trò chuyện này. Bấm Thử lại để bắt đầu cuộc mới.', retry: true })
      return { session: null, tokens }
    }
    const head = /not logged in|\/login|authenticat/i.test(said) || r?.status === 401 ? `Claude Code chưa đăng nhập hoặc phiên đã hết. Mở Terminal, chạy ${CLAUDE_LOGIN_COMMAND}, rồi thử lại.`
      : /limit/i.test(said) || r?.status === 429 ? 'Tài khoản Claude của bạn đã chạm hạn mức.'
        : 'Claude Code báo lỗi.'
    t.emit({ type: 'error', message: `${head}${said ? ` Claude Code nói: "${said}"` : ''}`, retry: !r || isPassingError(r.status) })
    return { session: t.session, tokens }
  } finally {
    running.delete(token)
    await rm(promptDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
