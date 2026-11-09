/**
 * Saved-version history of an SDUI template. The server keeps it (`GET …/templates/:id/versions`,
 * docs/sdui/template-history-api.md); until it does, each save is also kept in this browser.
 */
import type { BuilderNode } from './builderNode'
import type { SchemaChange } from './schemaDiff'

export interface TemplateVersion {
  /** Server version number; local entries have none. */
  version?: number
  name: string
  summary: string
  savedAt: number
  author?: string
  origin: 'server' | 'local'
  /** Local saves only (server versions are compared on demand): the first changes and how many there were in all. */
  changes?: SchemaChange[]
  changeCount?: number
}

export const SUMMARY_MAX_LENGTH = 200
export const LOCAL_HISTORY_LIMIT = 50
/** Changes kept per local save, to stay well inside the localStorage quota. */
export const LOCAL_CHANGES_LIMIT = 50
const storageKey = (templateId: string) => `cornerstone_sdui_history:${templateId}`

/** A node without `source` (the imported original) and with its children as ids, so a move marks the parent as edited. */
function nodeSignatures(root: BuilderNode) {
  const signatures = new Map<number, string>()
  const walk = (node: BuilderNode) => {
    const { source, children, ...own } = node
    signatures.set(node.id, JSON.stringify({ ...own, children: children?.map(child => child.id) }))
    children?.forEach(walk)
  }
  walk(root)
  return signatures
}

/** One line for the version list, e.g. `+1 added · 3 edited · renamed "A" → "B"`. `previous` is null for a new template. */
export function summarizeChange(previous: { name: string; tree: BuilderNode } | null, next: { name: string; tree: BuilderNode }): string {
  const after = nodeSignatures(next.tree)
  if (!previous) return clip(`Created · ${after.size} components`)
  const before = nodeSignatures(previous.tree)
  let added = 0, removed = 0, edited = 0
  after.forEach((signature, id) => { if (!before.has(id)) added++; else if (before.get(id) !== signature) edited++ })
  before.forEach((_, id) => { if (!after.has(id)) removed++ })
  const parts = [added && `+${added} added`, removed && `−${removed} removed`, edited && `${edited} edited`,
    previous.name !== next.name && `renamed “${previous.name}” → “${next.name}”`].filter(Boolean)
  return clip(parts.length ? parts.join(' · ') : 'No layer changes')
}

const clip = (text: string) => text.length > SUMMARY_MAX_LENGTH ? `${text.slice(0, SUMMARY_MAX_LENGTH - 1)}…` : text

export function loadLocalVersions(templateId: string): TemplateVersion[] {
  try {
    const rows = JSON.parse(localStorage.getItem(storageKey(templateId)) || '[]')
    return Array.isArray(rows) ? rows.map(row => ({ ...row, origin: 'local' as const })) : []
  } catch { return [] }
}

export function recordLocalVersion(templateId: string, entry: Omit<TemplateVersion, 'origin' | 'version' | 'changeCount'>) {
  const changes = entry.changes && { changes: entry.changes.slice(0, LOCAL_CHANGES_LIMIT), changeCount: entry.changes.length }
  const rows = [{ ...entry, ...changes, origin: 'local' as const }, ...loadLocalVersions(templateId)].slice(0, LOCAL_HISTORY_LIMIT)
  try { localStorage.setItem(storageKey(templateId), JSON.stringify(rows)) } catch { /* Storage full or blocked: history is best effort */ }
}

export function clearLocalVersions(templateId: string) {
  try { localStorage.removeItem(storageKey(templateId)) } catch { /* Storage blocked */ }
}

/** Server versions, then the local saves older than the first server version (made before the server kept history). */
export function mergeVersions(server: TemplateVersion[], local: TemplateVersion[]): TemplateVersion[] {
  const sorted = [...server].sort((a, b) => b.savedAt - a.savedAt)
  if (!sorted.length) return local
  const oldest = sorted[sorted.length - 1].savedAt
  return [...sorted, ...local.filter(entry => entry.savedAt < oldest)]
}
