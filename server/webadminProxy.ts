// Local proxy: App Hub page → /webadmin-proxy/* → the `webadmin` CLI on this machine → Webadmin API.
// Only on the Vite dev/preview server: the CLI signs requests and logs in with SSO as the person
// running it, so there is nothing equivalent on the hosted (Vercel) site.
// Validation, trimming and safety rules live in src/lib/webadmin/feedbackProxy.ts.
// Nothing is logged or stored; logs pass through memory only.
import { execFile } from 'node:child_process'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import {
  MAX_LOG_BYTES, WEBADMIN_PROXY_PATH, checkLocalRequest, extractCliJson, logFileName, parseListQuery, parseLogQuery,
  parseStatus, pickLogUrl, projectDetail, projectList, type CliStatus, type ProxyError, type WebadminEnv,
} from '../src/lib/webadmin/feedbackProxy'

const BIN = 'webadmin'
const CLI_TIMEOUT_MS = 45_000
const LOG_TIMEOUT_MS = 60_000

interface CliRun { stdout: string, stderr: string, missing: boolean }

function runCli(args: string[]): Promise<CliRun> {
  return new Promise(resolve => {
    execFile(BIN, args, { timeout: CLI_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } }, (error, stdout, stderr) => {
      const missing = (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') + (error && !missing && !stderr ? `\n✖ ${error.message}` : ''), missing })
    })
  })
}

// The CLI keeps one environment for the whole machine (~/.webadmin/config.json), so calls that
// may switch it run one at a time.
let queue: Promise<unknown> = Promise.resolve()
function serial<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task)
  queue = next.catch(() => undefined)
  return next
}

async function readStatus(): Promise<CliStatus> {
  const run = await runCli(['status'])
  if (run.missing) return { installed: false, loggedIn: false, expired: false, user: '', env: null }
  return parseStatus(run.stdout)
}

class ProxyFailure extends Error {
  constructor(readonly info: ProxyError) { super(info.message) }
}

const MISSING: ProxyError = { status: 503, error: 'cli_missing', message: 'Chưa cài Webadmin CLI trên máy này: npm i -g @momo-platform/webadmin-cli' }

/** Runs a data command in `env`, switching the CLI's environment first when needed. */
async function runInEnv(env: WebadminEnv, args: string[]): Promise<unknown> {
  return serial(async () => {
    const status = await readStatus()
    if (!status.installed) throw new ProxyFailure(MISSING)
    if (status.env !== env) {
      const set = await runCli(['env', 'set', env])
      if (set.missing) throw new ProxyFailure(MISSING)
      if (/✖/.test(set.stderr)) throw new ProxyFailure({ status: 502, error: 'env_switch_failed', message: `Không đổi được môi trường sang ${env}.` })
    }
    const run = await runCli(args)
    if (run.missing) throw new ProxyFailure(MISSING)
    const out = extractCliJson(run.stdout, run.stderr)
    if (!out.ok) {
      throw new ProxyFailure(out.kind === 'auth'
        ? { status: 401, error: 'not_logged_in', message: 'Chưa đăng nhập hoặc phiên đã hết hạn. Chạy: webadmin login' }
        : { status: 502, error: 'cli_error', message: out.message })
    }
    return out.json
  })
}

async function fetchLog(url: string): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LOG_TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'error' })
    if (!res.ok || !res.body) throw new ProxyFailure({ status: 502, error: 'log_fetch_failed', message: `Không tải được file log (HTTP ${res.status}).` })
    const declared = Number(res.headers.get('content-length') ?? 0)
    if (declared > MAX_LOG_BYTES) throw new ProxyFailure({ status: 413, error: 'log_too_large', message: 'File log nặng hơn 30 MB.' })
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_LOG_BYTES) {
        await reader.cancel()
        throw new ProxyFailure({ status: 413, error: 'log_too_large', message: 'File log nặng hơn 30 MB.' })
      }
      chunks.push(value)
    }
    return Buffer.concat(chunks).toString('utf8')
  } catch (err) {
    if (err instanceof ProxyFailure) throw err
    throw new ProxyFailure({ status: 502, error: 'log_fetch_failed', message: controller.signal.aborted ? 'Tải file log quá lâu (60 giây).' : 'Không tải được file log. Kiểm tra mạng/VPN.' })
  } finally {
    clearTimeout(timer)
  }
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  response.end(JSON.stringify(body))
}
const sendError = (response: ServerResponse, e: ProxyError) => send(response, e.status, { success: false, error: e.error, message: e.message })

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const blocked = checkLocalRequest(request.method ?? '', request.headers)
  if (blocked) return sendError(response, blocked)
  const url = new URL(request.url ?? '/', 'http://localhost')
  const route = url.pathname.replace(/\/+$/, '') || '/'

  try {
    if (route === '/status') {
      const status = await serial(readStatus)
      return send(response, 200, { success: true, ...status })
    }
    if (route === '/feedback') {
      const q = parseListQuery(url.searchParams)
      if (!q.ok) return sendError(response, q)
      const json = await runInEnv(q.env, q.args)
      return send(response, 200, { success: true, env: q.env, ...projectList(json) })
    }
    if (route === '/log') {
      const q = parseLogQuery(url.searchParams)
      if (!q.ok) return sendError(response, q)
      const json = await runInEnv(q.env, q.args)
      const detail = projectDetail(json)
      const logUrl = pickLogUrl(json)
      if (!logUrl) return sendError(response, { status: 404, error: 'no_log', message: detail.logCount ? 'Link log không thuộc CDN momocdn.net nên không tải.' : 'Feedback này không có file log.' })
      const text = await fetchLog(logUrl)
      return send(response, 200, { success: true, env: q.env, detail, fileName: logFileName(q.autoId, logUrl), size: Buffer.byteLength(text), text })
    }
    return sendError(response, { status: 404, error: 'not_found', message: 'Không có đường dẫn này.' })
  } catch (err) {
    if (err instanceof ProxyFailure) return sendError(response, err.info)
    return sendError(response, { status: 500, error: 'proxy_error', message: 'Lỗi proxy Webadmin.' })
  }
}

export function webadminProxy(): Plugin {
  // A hook must not return a function: Vite treats it as a middleware that runs after its own.
  const attach = (middlewares: { use: (path: string, fn: (req: IncomingMessage, res: ServerResponse) => void) => unknown }): void => {
    middlewares.use(WEBADMIN_PROXY_PATH, (req, res) => {
      handle(req, res).catch(() => sendError(res, { status: 500, error: 'proxy_error', message: 'Lỗi proxy Webadmin.' }))
    })
  }
  return {
    name: 'webadmin-proxy',
    configureServer(server) { attach(server.middlewares) },
    configurePreviewServer(server) { attach(server.middlewares) },
  }
}
