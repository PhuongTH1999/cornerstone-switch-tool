/**
 * Snapshot layout để preview trên mini app: dựng payload gửi be-platform và link mở mini app.
 * QR/link chỉ mang snapshotId, không bao giờ mang layout hay dữ liệu người dùng.
 */
import { buildMiniAppUrl } from '../miniAppUrl'
import { maskSensitive, unwrapLayout } from './inspector'
import type { InspectPlatform } from './inspector'

export const SNAPSHOT_PATH = '/cornerstone-package/layout-snapshots'
export const SNAPSHOT_MAX_BYTES = 256 * 1024
/** be-platform giữ meta tối đa 100 ký tự mỗi giá trị */
export const SNAPSHOT_META_MAX_CHARS = 100
export const SNAPSHOT_ENVS = ['staging', 'dev'] as const

export interface SnapshotMeta {
  refId: string
  blockId: string
  platform: InspectPlatform
  env: typeof SNAPSHOT_ENVS[number]
  appVersion: string
}

export interface SnapshotBody {
  layout: Record<string, unknown>
  meta: Record<string, string>
}

export type BuildResult = { ok: true; body: string; sizeBytes: number; masked: string[] } | { ok: false; error: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Phần layout (đã bóc `data` nếu là response API) và danh sách giá trị nhạy cảm đã che */
export function extractLayout(text: string): { ok: true; layout: Record<string, unknown>; masked: string[] } | { ok: false; error: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, error: 'Response không phải JSON hợp lệ.' }
  }
  if (isObj(parsed) && parsed.success === false) return { ok: false, error: 'Response báo success = false, không có layout để tạo QR.' }
  const { value } = unwrapLayout(parsed)
  if (!isObj(value) || !Array.isArray(value.lazy_loads)) {
    return { ok: false, error: 'Layout cần có mảng lazy_loads (có thể rỗng) để tạo snapshot.' }
  }
  const { value: masked, paths } = maskSensitive(value)
  return { ok: true, layout: masked as Record<string, unknown>, masked: paths }
}

export function buildSnapshotBody(text: string, meta: SnapshotMeta): BuildResult {
  const extracted = extractLayout(text)
  if (!extracted.ok) return extracted
  if (!(SNAPSHOT_ENVS as readonly string[]).includes(meta.env)) return { ok: false, error: 'env phải là staging hoặc dev.' }
  const body: SnapshotBody = {
    layout: extracted.layout,
    meta: { refId: meta.refId.trim(), blockId: meta.blockId.trim(), platform: meta.platform, env: meta.env, appVersion: meta.appVersion.trim() },
  }
  const tooLong = Object.entries(body.meta).find(([, v]) => v.length > SNAPSHOT_META_MAX_CHARS)
  if (tooLong) return { ok: false, error: `meta.${tooLong[0]} dài quá ${SNAPSHOT_META_MAX_CHARS} ký tự.` }
  const json = JSON.stringify(body)
  const sizeBytes = new TextEncoder().encode(json).length
  if (sizeBytes > SNAPSHOT_MAX_BYTES) {
    return { ok: false, error: `Layout ${Math.round(sizeBytes / 1024)} KB vượt giới hạn ${SNAPSHOT_MAX_BYTES / 1024} KB.` }
  }
  return { ok: true, body: json, sizeBytes, masked: extracted.masked }
}

export interface CreatedSnapshot {
  id: string
  expiresAt: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const MIGRATION_MESSAGE =
  'be-platform chưa có bảng snapshot: chạy migration `cornerstone-package/migrations/003_create_layout_snapshots.sql` trong Supabase SQL Editor (xem LAYOUT_SNAPSHOT_API.md).'
export const ROUTE_MISSING_MESSAGE =
  'be-platform chưa có route /layout-snapshots: cập nhật và chạy lại hoặc deploy be-platform bản mới.'
export const BACKEND_DOWN_MESSAGE = 'be-platform không phản hồi: kiểm tra be-platform có đang chạy trên :3000 không.'

/** Lỗi mạng của fetch (TypeError) hoặc proxy dev không tới được be-platform */
export function networkFailureMessage(): string {
  return BACKEND_DOWN_MESSAGE
}

const withStatus = (status: number, message: string) => `HTTP ${status} · ${message}`

/**
 * Chuyển lỗi của POST thành thông điệp tiếng Việt cụ thể, luôn kèm HTTP status.
 * `rawText` là body gốc: cần để phân biệt 404 rỗng/HTML (be-platform chưa có route) với 404 JSON của API.
 */
export function describeCreateFailure(status: number, body: unknown, rawText = ''): string {
  const data = isObj(body) ? body : {}
  const serverMessage = typeof data.error === 'string' ? data.error : typeof data.message === 'string' ? data.message : ''
  const isJson = isObj(body)
  if (!isJson) {
    if (status === 404 || status === 405 || /^\s*</.test(rawText)) return withStatus(status, ROUTE_MISSING_MESSAGE)
    if (status >= 500) return withStatus(status, BACKEND_DOWN_MESSAGE)
    return withStatus(status, `Response không phải JSON (${rawText.length} ký tự).`)
  }
  if (status === 503 && /not initialized/i.test(serverMessage)) return withStatus(status, MIGRATION_MESSAGE)
  if (status === 413) return withStatus(status, serverMessage ? `${serverMessage} (layout quá lớn)` : 'Layout quá lớn.')
  if (status === 429) return withStatus(status, `${serverMessage || 'Gọi quá nhanh'} (thử lại sau)`)
  return withStatus(status, serverMessage || 'Lỗi không rõ')
}

/** Đọc response POST; ném lỗi dễ hiểu nếu sai dạng hoặc id không phải uuid (id đi vào link/QR) */
export function parseCreated(status: number, body: unknown, rawText = ''): CreatedSnapshot {
  if (status < 200 || status >= 300) throw new Error(describeCreateFailure(status, body, rawText))
  const data = isObj(body) ? body : {}
  if (typeof data.id !== 'string' || !UUID.test(data.id)) throw new Error('API trả id không hợp lệ.')
  if (typeof data.expiresAt !== 'string' || Number.isNaN(new Date(data.expiresAt).getTime())) throw new Error('API trả expiresAt không hợp lệ.')
  return { id: data.id, expiresAt: data.expiresAt }
}

/** Như parseCreated nhưng nhận body dạng text (JSON hay không đều được) */
export function parseCreatedText(status: number, text: string): CreatedSnapshot {
  let body: unknown
  try { body = JSON.parse(text) } catch { body = undefined }
  return parseCreated(status, body, text)
}

export function snapshotLink(baseUrl: string, snapshotId: string): string {
  return buildMiniAppUrl(baseUrl, snapshotId, 'snapshotId')
}

/** Đường dẫn đọc lại bản bare layout, để hiển thị và dùng trong contract */
export function snapshotJsonPath(id: string): string {
  return `${SNAPSHOT_PATH}/${encodeURIComponent(id)}/json`
}
