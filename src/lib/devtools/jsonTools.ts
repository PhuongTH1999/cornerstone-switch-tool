/**
 * Thao tác trên text JSON cho tab JSON và Response JSON của Dev Tools.
 * Hàm thuần: nhận text, trả text mới hoặc lỗi. Không lưu, không gọi mạng.
 */
import { unwrapLayout } from './inspector'

export type JsonPath = (string | number)[]
export type ToolResult = { ok: true; text: string } | { ok: false; error: string }

const fail = (error: string): ToolResult => ({ ok: false, error })
const parseError = (err: unknown) => `JSON không hợp lệ: ${(err as Error).message}`

function parse(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  if (text.trim() === '') return { ok: false, error: 'Chưa có nội dung.' }
  try { return { ok: true, value: JSON.parse(text) } } catch (err) { return { ok: false, error: parseError(err) } }
}

export function formatJson(text: string, indent = 2): ToolResult {
  const p = parse(text)
  return p.ok ? { ok: true, text: JSON.stringify(p.value, null, indent) } : fail(p.error)
}

export function minifyJson(text: string): ToolResult {
  const p = parse(text)
  return p.ok ? { ok: true, text: JSON.stringify(p.value) } : fail(p.error)
}

const sortDeep = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortDeep)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort((a, b) => a.localeCompare(b)).map(k => [k, sortDeep((value as Record<string, unknown>)[k])]))
  }
  return value
}

/** Sắp xếp key của mọi object theo bảng chữ cái; thứ tự phần tử mảng giữ nguyên */
export function sortKeysJson(text: string, indent = 2): ToolResult {
  const p = parse(text)
  return p.ok ? { ok: true, text: JSON.stringify(sortDeep(p.value), null, indent) } : fail(p.error)
}

/**
 * Bỏ escape: JSON bị nhúng thành chuỗi, ví dụ `"{\"a\":1}"` hoặc `{\"a\":1}` (copy từ log),
 * thành JSON thường đã format. Lặp tối đa 3 lớp chuỗi lồng nhau.
 */
export function unescapeJson(text: string, indent = 2): ToolResult {
  const trimmed = text.trim()
  if (trimmed === '') return fail('Chưa có nội dung.')
  let value: unknown
  try {
    value = JSON.parse(trimmed)
  } catch {
    try { value = JSON.parse(`"${trimmed}"`) } catch { return fail('Không thấy chuỗi JSON bị escape để bỏ.') }
  }
  let layers = 0
  while (typeof value === 'string' && layers < 3) {
    try { value = JSON.parse(value) } catch { break }
    layers++
  }
  if (typeof value === 'string') return fail('Nội dung là một chuỗi thường, không chứa JSON.')
  return { ok: true, text: JSON.stringify(value, null, indent) }
}

/** Escape: biến JSON thành một chuỗi (dạng `"{\"a\":1}"`) để nhúng vào JSON khác hoặc code */
export function escapeJson(text: string): ToolResult {
  const p = parse(text)
  return p.ok ? { ok: true, text: JSON.stringify(JSON.stringify(p.value)) } : fail(p.error)
}

export interface JsonStats {
  valid: boolean
  error?: string
  bytes: number
  /** object / array / string / number / boolean / null */
  kind?: string
  /** Số key (object) hoặc số phần tử (mảng) ở cấp ngoài cùng */
  size?: number
}

export function jsonStats(text: string): JsonStats {
  const bytes = new TextEncoder().encode(text).length
  if (text.trim() === '') return { valid: false, bytes }
  try {
    const value = JSON.parse(text)
    const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
    const size = Array.isArray(value) ? value.length : value && typeof value === 'object' ? Object.keys(value).length : undefined
    return { valid: true, bytes, kind, size }
  } catch (err) {
    return { valid: false, bytes, error: (err as Error).message }
  }
}

export const formatBytes = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(2)} MB`)

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Vị trí thật trong mảng của phần tử object thứ `n` (native bỏ phần tử không phải object khi đánh số) */
function nthObject(list: unknown, n: number): number | null {
  if (!Array.isArray(list)) return null
  let seen = -1
  for (let i = 0; i < list.length; i++) {
    if (isObj(list[i])) seen++
    if (seen === n) return i
  }
  return null
}

/**
 * Đường dẫn trong response tới block (hoặc zone) mà Inspector đánh số, để editor cuộn tới.
 * `block` là số thứ tự block Inspector hiển thị (chỉ đếm phần tử là object); `zone` là vị trí trong data của block.
 */
export function layoutPath(text: string, target: { block?: number; zone?: number; floating?: boolean }): JsonPath | null {
  let data: unknown
  try { data = JSON.parse(text) } catch { return null }
  const { value, unwrapped } = unwrapLayout(data)
  if (!isObj(value)) return null
  const base: JsonPath = unwrapped ? ['data'] : []

  if (target.floating && target.zone !== undefined) {
    const i = nthObject(value.first_loads, target.zone)
    return i === null ? null : [...base, 'first_loads', i]
  }
  if (target.block === undefined) return null
  const b = nthObject(value.lazy_loads, target.block)
  if (b === null) return null
  const blockPath: JsonPath = [...base, 'lazy_loads', b]
  if (target.zone === undefined) return blockPath
  // Zone của block được đánh số theo vị trí thật trong data (kể cả phần tử không phải object)
  const block = (value.lazy_loads as unknown[])[b] as Record<string, unknown>
  return Array.isArray(block.data) && target.zone < block.data.length ? [...blockPath, 'data', target.zone] : blockPath
}
