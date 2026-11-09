/**
 * Logic dùng chung của proxy gọi CNS layout API (dev proxy của Vite và Vercel function api/cns-layout.ts).
 * Trình duyệt không gọi trực tiếp được (preflight CORS bị 404), nên request đi qua server của tool.
 *
 * Quy tắc an toàn: chỉ POST tới đúng một URL upstream, chỉ môi trường staging/dev, chỉ forward
 * Content-Type, app_version, env, body ≤ 16 KB, timeout ~10 s, không log và không lưu gì về body hay header.
 * Module thuần: không import module Node.
 */

export const CNS_UPSTREAM_URL = 'https://m.mservice.io/cornerstone-portal-app/internal/v1/app'
export const CNS_PROXY_PATH = '/cns-layout'
export const ALLOWED_ENVS = ['staging', 'dev'] as const
export const MAX_BODY_BYTES = 16 * 1024
export const UPSTREAM_TIMEOUT_MS = 10_000
/** Giới hạn dung lượng response trả về trình duyệt */
export const MAX_RESPONSE_BYTES = 4 * 1024 * 1024

export type HeaderBag = Record<string, string | string[] | undefined>

export interface ProxyRequest {
  method: string
  headers: HeaderBag
  body: string
}

export interface ProxyResponse {
  status: number
  headers: Record<string, string>
  body: string
}

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }

const fail = (status: number, error: string, message: string, extra: Record<string, string> = {}): ProxyResponse => ({
  status,
  headers: { ...JSON_HEADERS, ...extra },
  body: JSON.stringify({ success: false, error, message }),
})

export function headerValue(headers: HeaderBag, name: string): string | undefined {
  const key = Object.keys(headers).find(k => k.toLowerCase() === name.toLowerCase())
  const value = key === undefined ? undefined : headers[key]
  return Array.isArray(value) ? value[0] : value
}

export interface Validated {
  ok: true
  headers: { 'Content-Type': string; app_version: string; env: string }
}

/** Kiểm tra request; không đụng tới mạng. */
export function validateProxyRequest(req: ProxyRequest): Validated | { ok: false; response: ProxyResponse } {
  if (req.method !== 'POST') return { ok: false, response: fail(405, 'method_not_allowed', 'Chỉ hỗ trợ POST.', { Allow: 'POST' }) }

  const env = (headerValue(req.headers, 'env') ?? '').trim().toLowerCase()
  if (!env) return { ok: false, response: fail(400, 'env_required', 'Thiếu header env (staging hoặc dev).') }
  if (!(ALLOWED_ENVS as readonly string[]).includes(env)) {
    return { ok: false, response: fail(403, 'env_not_allowed', `env "${env}" không được phép: proxy chỉ cho staging hoặc dev (chặn production).`) }
  }

  const appVersion = (headerValue(req.headers, 'app_version') ?? '').trim()
  if (!/^\d{1,9}$/.test(appVersion)) {
    return { ok: false, response: fail(400, 'app_version_invalid', 'Header app_version phải là số nguyên (ví dụ 50401).') }
  }

  const bytes = new TextEncoder().encode(req.body).length
  if (bytes > MAX_BODY_BYTES) return { ok: false, response: fail(413, 'body_too_large', `Body ${bytes} byte vượt giới hạn ${MAX_BODY_BYTES}.`) }
  let parsed: unknown
  try {
    parsed = JSON.parse(req.body)
  } catch {
    return { ok: false, response: fail(400, 'body_invalid', 'Body phải là JSON hợp lệ.') }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, response: fail(400, 'body_invalid', 'Body phải là một object JSON.') }
  }
  return { ok: true, headers: { 'Content-Type': 'application/json', app_version: appVersion, env } }
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; redirect: 'manual'; signal: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>

/** Xử lý một request proxy: kiểm tra rồi gọi upstream đúng một URL cố định. */
export async function handleCnsLayout(req: ProxyRequest, doFetch: FetchLike = fetch as unknown as FetchLike, timeoutMs = UPSTREAM_TIMEOUT_MS): Promise<ProxyResponse> {
  const checked = validateProxyRequest(req)
  if (!checked.ok) return checked.response

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const upstream = await doFetch(CNS_UPSTREAM_URL, {
      method: 'POST', headers: checked.headers, body: req.body, redirect: 'manual', signal: controller.signal,
    })
    const text = await upstream.text()
    if (text.length > MAX_RESPONSE_BYTES) return fail(502, 'response_too_large', 'Response upstream quá lớn.')
    // Upstream status đi qua nguyên vẹn để trình duyệt thấy đúng lỗi; body luôn được trả như JSON/text.
    return { status: upstream.status, headers: { ...JSON_HEADERS }, body: text }
  } catch (err) {
    if (controller.signal.aborted) return fail(504, 'upstream_timeout', `Upstream không trả lời trong ${Math.round(timeoutMs / 1000)} giây.`)
    void err
    return fail(502, 'upstream_unreachable', 'Không kết nối được upstream (cần VPN/mạng nội bộ?).')
  } finally {
    clearTimeout(timer)
  }
}
