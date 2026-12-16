// The helper's HTTP server. It checks who is calling, then hands over to the same code yarn dev uses:
// 1. Host: only this address, so a site cannot reach it under its own name (DNS rebinding).
// 2. Origin: only App Hub's pages. Everyone else is refused and gets no CORS headers.
// 3. Token from pairing, for everything except status and pair.
// /ai-proxy/mcp is for the Claude Code process alone: it has no Origin and brings its own pass for each question.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { handleAi, type HelperMode } from '../../../server/aiProxy'
import { handleWebadmin } from '../../../server/webadminProxy'
import { AI_HEADER, AI_PROXY_PATH } from '../../../src/lib/ai/aiRules'
import { MCP_ROUTE } from '../../../src/lib/ai/claudeCode'
import { PROXY_HEADER, WEBADMIN_PROXY_PATH } from '../../../src/lib/webadmin/feedbackProxy'
import {
  HELPER_APP, HELPER_PAIR_PATH, HELPER_PROTOCOL, HELPER_SETUP_PATH, HELPER_STATUS_PATH, HELPER_UNPAIR_PATH, readBearer,
  type HelperErrorCode, type HelperStatus, type PairResponse, type SetupStatus,
} from '../../../src/lib/helper/protocol'
import { cachedCheck } from './checks'
import type { Pairing } from './pairing'

export interface HelperOptions {
  version: string
  build?: string
  pairing: Pairing
  origins: readonly string[]
  conversations?: HelperMode['conversations']
  confirm?: HelperMode['confirm']
  /** Looks at the machine for GET /helper/setup. */
  check?: () => Promise<SetupStatus>
  onPaired?: (origin: string) => void
  onUnpaired?: (origin: string) => void
}

const MAX_PAIR_BODY = 1024

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  response.end(JSON.stringify(body))
}
const refuse = (response: ServerResponse, status: number, error: HelperErrorCode | 'proxy_error', message: string): void => send(response, status, { success: false, error, message })

async function readCode(request: IncomingMessage): Promise<{ code: unknown } | null> {
  let text = ''
  for await (const chunk of request) {
    text += String(chunk)
    if (text.length > MAX_PAIR_BODY) return null
  }
  try {
    const v = JSON.parse(text) as { code?: unknown } | null
    return v && typeof v === 'object' ? { code: v.code } : null
  } catch { return null }
}

/** '/ai-proxy/chat?x' under '/ai-proxy' → '/chat?x'; null when the path is not under it. */
function under(url: URL, prefix: string): string | null {
  if (!url.pathname.startsWith(`${prefix}/`)) return null
  const rest = url.pathname.slice(prefix.length)
  // '//x' would be read as a host name further on
  return rest.startsWith('//') ? null : rest + url.search
}

export function createHelper(o: HelperOptions): Server {
  const pages = new Set(o.origins)
  const check = cachedCheck(o.check)

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const { port } = server.address() as AddressInfo
    if (request.headers.host !== `127.0.0.1:${port}`) return refuse(response, 403, 'not_local', 'App Hub Helper chỉ nhận kết nối từ máy này.')
    const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`)
    const origin = request.headers.origin
    const ai = under(url, AI_PROXY_PATH)

    if (ai?.split('?')[0] === MCP_ROUTE && origin === undefined) {
      request.url = ai
      return handleAi(request, response, { pages })
    }

    if (origin === undefined || !pages.has(origin)) return refuse(response, 403, 'origin_not_allowed', 'Trang này không được dùng App Hub Helper.')
    response.setHeader('Access-Control-Allow-Origin', origin)
    response.setHeader('Vary', 'Origin')
    if (request.method === 'OPTIONS') {
      response.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, POST',
        'Access-Control-Allow-Headers': ['authorization', 'content-type', AI_HEADER, PROXY_HEADER].join(', '),
        'Access-Control-Max-Age': '600',
        ...(request.headers['access-control-request-local-network'] === 'true' ? { 'Access-Control-Allow-Local-Network': 'true' } : {}),
        ...(request.headers['access-control-request-private-network'] === 'true' ? { 'Access-Control-Allow-Private-Network': 'true' } : {}),
      })
      response.end()
      return
    }

    if (url.pathname === HELPER_STATUS_PATH && request.method === 'GET') {
      const proof = o.pairing.prove(origin, url.searchParams.get('id') ?? '', url.searchParams.get('nonce') ?? '')
      return send(response, 200, { app: HELPER_APP, version: o.version, protocol: HELPER_PROTOCOL, ...(o.build ? { build: o.build } : {}), paired: !!proof, ...(proof ? { proof } : {}) } satisfies HelperStatus)
    }
    if (url.pathname === HELPER_PAIR_PATH && request.method === 'POST') {
      const body = await readCode(request)
      if (!body) return refuse(response, 400, 'bad_request', 'Thiếu mã ghép nối.')
      const r = o.pairing.pair(origin, body.code)
      if (!r.ok) return refuse(response, r.status, r.error, r.message)
      o.onPaired?.(origin)
      return send(response, 200, { id: r.id, token: r.token } satisfies PairResponse)
    }

    const token = readBearer(request.headers.authorization)
    if (!o.pairing.check(origin, token)) return refuse(response, 401, 'not_paired', 'Trình duyệt này chưa ghép nối với App Hub Helper, hoặc ghép nối đã hết hạn.')
    if (url.pathname === HELPER_UNPAIR_PATH && request.method === 'POST') {
      o.pairing.revoke(origin, token)
      o.onUnpaired?.(origin)
      return send(response, 200, { success: true })
    }
    if (url.pathname === HELPER_SETUP_PATH && request.method === 'GET') return send(response, 200, await check())
    if (ai) {
      request.url = ai
      return handleAi(request, response, { pages, conversations: o.conversations, confirm: o.confirm })
    }
    const webadmin = under(url, WEBADMIN_PROXY_PATH)
    if (webadmin) {
      request.url = webadmin
      return handleWebadmin(request, response, pages)
    }
    return refuse(response, 404, 'not_found', 'Không có đường dẫn này.')
  }

  const server = createServer((request, response) => {
    handle(request, response).catch(() => {
      if (response.headersSent) response.end()
      else refuse(response, 500, 'proxy_error', 'App Hub Helper gặp lỗi.')
    })
  })
  return server
}
