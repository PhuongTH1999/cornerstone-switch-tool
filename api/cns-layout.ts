// Vercel serverless function cho /cns-layout (xem rewrites trong vercel.json).
// Logic và giới hạn nằm ở src/lib/devtools/cnsProxy.ts, chỉ cho staging/dev. Không log và không lưu gì.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { MAX_BODY_BYTES, handleCnsLayout } from '../src/lib/devtools/cnsProxy.js'

type VercelRequest = IncomingMessage & { body?: unknown }

async function bodyOf(req: VercelRequest): Promise<{ body: string; tooLarge: boolean }> {
  // Vercel có thể đã parse sẵn JSON vào req.body
  if (typeof req.body === 'string') return { body: req.body, tooLarge: false }
  if (req.body !== undefined && req.body !== null && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return { body: JSON.stringify(req.body), tooLarge: false }
  }
  if (Buffer.isBuffer(req.body)) return { body: req.body.toString('utf8'), tooLarge: false }
  const chunks: Buffer[] = []
  let size = 0
  let tooLarge = false
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > MAX_BODY_BYTES) tooLarge = true
    else chunks.push(chunk as Buffer)
  }
  return { body: Buffer.concat(chunks).toString('utf8'), tooLarge }
}

export default async function handler(req: VercelRequest, res: ServerResponse): Promise<void> {
  try {
    const { body, tooLarge } = await bodyOf(req)
    const result = tooLarge
      ? { status: 413, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ success: false, error: 'body_too_large', message: `Body vượt giới hạn ${MAX_BODY_BYTES} byte.` }) }
      : await handleCnsLayout({ method: req.method ?? '', headers: req.headers, body })
    res.writeHead(result.status, result.headers)
    res.end(result.body)
  } catch {
    res.writeHead(500, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ success: false, error: 'proxy_error', message: 'Lỗi proxy.' }))
  }
}
