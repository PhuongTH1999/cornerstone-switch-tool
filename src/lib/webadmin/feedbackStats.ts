/**
 * Numbers for the Miniapp home: how many feedback, how many the app sent by itself, which error codes
 * come up most, which mini apps get the most feedback.
 *
 * Errors the app sends by itself come with source "background" and text like
 * "413 - P14 - Load RNParentExecutor bundle failed by timeout 60000ms …". What 413 / P14 mean is not
 * documented in the Webadmin CLI, so groups show the code and the error's own words, never a made-up name.
 *
 * Pure module: the proxy (server) counts with it, so only totals reach the browser, never the rows.
 */
import type { FeedbackRow } from './feedbackProxy'

export const AUTO_SOURCE = 'background'

const CODE_RE = /^\s*(\d{3})\s*-\s*([A-Z]{1,3}\d{1,3})\s*-\s*/

export interface ErrorCode {
  /** For display: "413 · P14" */
  code: string
  /** What Webadmin's search matches: "413 - P14" */
  search: string
  /** The error message after the code */
  rest: string
}

export function errorCode(text: string): ErrorCode | null {
  const m = CODE_RE.exec(text)
  if (!m) return null
  return { code: `${m[1]} · ${m[2]}`, search: `${m[1]} - ${m[2]}`, rest: text.slice(m[0].length) }
}

/**
 * Short, stable wording of an error message, so the same error from many phones reads the same:
 * ids, paths, links and numbers are masked, and the message stops before its details.
 */
export function errorLabel(rest: string): string {
  const text = rest
    .replace(/[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f-]{14,}/g, '…')
    .replace(/https?:\/\/\S+/g, '…')
    .replace(/(file:\/\/)?\/[^\s,;:)\]]+/g, '…')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
  const head = text.split(/\s[{([]|[.:]\s/)[0].trim()
  return head.length > 80 ? `${head.slice(0, 79)}…` : head
}

export interface ErrorGroup {
  code: string
  search: string
  /** The most common wording in the group */
  label: string
  count: number
  /** Different wordings seen under the same code */
  variants: number
}

export interface AppCount { appId: string, count: number }

export interface FeedbackStats {
  /** Rows counted (may be fewer than the total when the range is very large) */
  counted: number
  /** Sent by the app itself (source "background") */
  auto: number
  /** Written by a person */
  user: number
  /** All codes, most first */
  groups: ErrorGroup[]
  /** Auto errors without a code */
  autoWithoutCode: number
  /** Top mini apps, most first */
  apps: AppCount[]
}

type Row = Pick<FeedbackRow, 'source' | 'text' | 'miniAppId'>

/** Sent by the app itself, not written by a person */
export const isAutoError = (row: Pick<FeedbackRow, 'source' | 'text'>): boolean => row.source === AUTO_SOURCE || errorCode(row.text) !== null

/** "user" = written by a person, "auto" = sent by the app */
export type FeedbackKind = 'user' | 'auto'

export function summarize(rows: Row[], topApps = 5): FeedbackStats {
  let auto = 0
  let autoWithoutCode = 0
  const groups = new Map<string, { search: string, count: number, labels: Map<string, number> }>()
  const apps = new Map<string, number>()

  for (const row of rows) {
    const code = errorCode(row.text)
    if (row.source === AUTO_SOURCE || code) {
      auto++
      if (!code) { autoWithoutCode++; continue }
      const group = groups.get(code.code) ?? { search: code.search, count: 0, labels: new Map<string, number>() }
      group.count++
      const label = errorLabel(code.rest)
      group.labels.set(label, (group.labels.get(label) ?? 0) + 1)
      groups.set(code.code, group)
    }
    if (row.miniAppId) apps.set(row.miniAppId, (apps.get(row.miniAppId) ?? 0) + 1)
  }

  const byCount = <T extends { count: number }>(a: T, b: T) => b.count - a.count
  return {
    counted: rows.length,
    auto,
    user: rows.length - auto,
    autoWithoutCode,
    groups: [...groups].map(([code, g]) => ({
      code,
      search: g.search,
      label: [...g.labels].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '',
      count: g.count,
      variants: g.labels.size,
    })).sort(byCount),
    apps: [...apps].map(([appId, count]) => ({ appId, count })).sort(byCount).slice(0, topApps),
  }
}
