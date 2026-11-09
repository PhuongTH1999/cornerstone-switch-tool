// Dev/preview proxy: browser → /cns-layout → CNS layout API (staging/dev only).
// Logic và giới hạn nằm ở src/lib/devtools/cnsProxy.ts (dùng chung với api/cns-layout.ts trên Vercel).
// Không log và không lưu body hay header.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { CNS_PROXY_PATH, MAX_BODY_BYTES, handleCnsLayout } from '../src/lib/devtools/cnsProxy'

function readBody(request: IncomingMessage): Promise<{ body: string; tooLarge: boolean }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let tooLarge = false
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) tooLarge = true
      else chunks.push(chunk)
    })
    request.on('end', () => resolve({ body: Buffer.concat(chunks).toString('utf8'), tooLarge }))
    request.on('error', reject)
  })
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const { body, tooLarge } = await readBody(request)
  const result = tooLarge
    ? { status: 413, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ success: false, error: 'body_too_large', message: `Body vượt giới hạn ${MAX_BODY_BYTES} byte.` }) }
    : await handleCnsLayout({ method: request.method ?? '', headers: request.headers, body })
  response.writeHead(result.status, result.headers)
  response.end(result.body)
}

export function cnsLayoutProxy(): Plugin {
  // Hàm hook không được trả giá trị: Vite hiểu một hàm được trả về là middleware chạy sau.
  const attach = (middlewares: { use: (path: string, fn: (req: IncomingMessage, res: ServerResponse) => void) => unknown }): void => {
    middlewares.use(CNS_PROXY_PATH, (req, res) => {
      handle(req, res).catch(() => {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ success: false, error: 'proxy_error', message: 'Lỗi proxy.' }))
      })
    })
  }
  return {
    name: 'cns-layout-proxy',
    configureServer(server) { attach(server.middlewares) },
    configurePreviewServer(server) { attach(server.middlewares) },
  }
}
