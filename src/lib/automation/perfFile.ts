import type { RunMeta } from './client'

// Reads a momo-perf .jsonl file in the browser, so the page can show what will be sent before sending it.

/** The server takes a 5 MB request body; 4 KB stay free for the run's details. Escaped quotes make a raw file about 19% larger. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024 - 4096
export const TOO_LARGE = 'File quá lớn: gửi từ web được tối đa khoảng 4 MB. Hãy dùng lệnh momo-perf upload, lệnh này gửi từng phần.'
export const MAX_LINE_BYTES = 8 * 1024
export const MAX_LINES = 50_000

const EVENTS = new Set(['begin', 'end', 'mark', 'run'])
const bytes = (text: string) => new TextEncoder().encode(text).length
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined)

export interface PerfFile {
  /** Only begin/end/mark/run lines, ready to send. */
  jsonl: string
  meta: RunMeta
  events: number
  iterations: number
  iterationsOk: number
  pkgs: string[]
  /** Lines left out: not JSON, not a benchmark event, or too long. The file's own meta/hello lines are not counted. */
  skipped: number
}

export function readPerfFile(source: string): PerfFile {
  const lines: string[] = []
  const pkgs = new Set<string>()
  const cases = new Set<string>()
  const meta: RunMeta = { tool: 'momo-perf' }
  let skipped = 0, iterations = 0, iterationsOk = 0

  for (const raw of source.split(/\r?\n/)) {
    if (!raw.trim()) continue
    let value: Record<string, unknown>
    try { value = JSON.parse(raw) } catch { skipped++; continue }
    if (!value || typeof value !== 'object' || Array.isArray(value)) { skipped++; continue }

    if (value.plat === 'android' || value.plat === 'ios') meta.plat ??= value.plat
    if (value.meta === true) {
      const device = { id: text(value.device), model: text(value.model), os: text(value.os) }
      if (device.id || device.model || device.os) meta.device ??= device
      meta.startedAt ??= text(value.recordedAt)
      continue
    }
    if (value.hello === true) {
      const id = text(value.bundleId)
      if (id) meta.app ??= { id }
      continue
    }
    if (value.v !== 1 || typeof value.ev !== 'string' || !EVENTS.has(value.ev) || typeof value.pkg !== 'string') { skipped++; continue }

    let line = raw.trim()
    if (value.ev === 'run') {
      // `shot` is the path of a screenshot on the sender's machine; the hub never gets screenshots
      if ('shot' in value) { const { shot: _shot, ...rest } = value; line = JSON.stringify(rest) }
    }
    if (bytes(line) > MAX_LINE_BYTES) { skipped++; continue }
    if (value.ev === 'run') {
      iterations++
      if (value.ok === true) iterationsOk++
      if (typeof value.case === 'string') cases.add(value.case)
    }
    pkgs.add(value.pkg)
    lines.push(line)
  }

  if (!lines.length) throw new Error('File không có sự kiện benchmark nào. Cần file .jsonl do momo-perf record hoặc momo-perf run ghi ra.')
  if (lines.length > MAX_LINES) throw new Error(`File có ${lines.length.toLocaleString('vi-VN')} dòng, quá giới hạn ${MAX_LINES.toLocaleString('vi-VN')} dòng mỗi lần chạy.`)
  const jsonl = lines.join('\n')
  // Measured as sent: quotes are escaped inside the JSON request body
  if (bytes(JSON.stringify(jsonl)) > MAX_IMPORT_BYTES) throw new Error(TOO_LARGE)
  if (cases.size) meta.cases = [...cases]
  return { jsonl, meta, events: lines.length - iterations, iterations, iterationsOk, pkgs: [...pkgs], skipped }
}
