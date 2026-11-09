import { notifyRequestError } from '../lib/requestFeedback'
import { request, REQUEST_TIMEOUT_MS } from '../lib/http'
import { loadLocalVersions, mergeVersions, type TemplateVersion } from '../lib/templateHistory'
import { useCallback, useEffect, useState } from 'react'
import API_BASE_URL from '../config/api'

export interface SavedSchema {
  id?: string
  name: string
  tree?: unknown
  ts?: number
  createdAt?: string
  updatedAt?: string
}

export const TEMPLATE_CHANGED_EVENT = 'sdui-templates-changed'
export const templateKey = (schema: SavedSchema) => String(schema.id || `name:${schema.name}`)
const TEMPLATES_URL = `${API_BASE_URL.replace(/\/+$/, '')}/cornerstone-package/sdui/templates`

function requestHeaders(json = false) {
  const token = localStorage.getItem('cornerstone_access_token')
  return { Accept: 'application/json', ...(json ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }
}

async function readResponse(response: Response) {
  if (response.status === 204 || response.status === 205) return null
  const contentType = response.headers.get('content-type') || ''
  const body = contentType.includes('json') ? await response.json() : await response.text()
  if (!response.ok) {
    const message = typeof body === 'object' && body ? body.message || body.error : body
    throw new Error(message || `Request failed (HTTP ${response.status})`)
  }
  return body
}

const unwrapPayload = (payload: any): any => payload?.data ?? payload?.result ?? payload?.template ?? payload
const schemaJson = (payload: any): unknown => {
  const value = unwrapPayload(payload)
  return value?.json ?? value?.schema ?? value?.tree ?? value?.data_schema ?? value?.dataSchema ?? value
}

function normalizeTemplate(payload: any): SavedSchema {
  const value = unwrapPayload(payload) || {}
  const date = value.updated_at || value.updatedAt || value.created_at || value.createdAt
  return {
    id: value.id == null ? undefined : String(value.id),
    name: value.name ?? value.template_name ?? value.templateName ?? value.title ?? 'Untitled template',
    tree: value.tree ?? value.json ?? value.schema ?? value.data_schema ?? value.dataSchema,
    ts: value.ts ?? (date ? new Date(date).getTime() : undefined),
    createdAt: value.created_at ?? value.createdAt,
    updatedAt: value.updated_at ?? value.updatedAt,
  }
}

function normalizeList(payload: any): SavedSchema[] {
  const value = unwrapPayload(payload)
  const rows = Array.isArray(value) ? value : value?.items ?? value?.templates ?? value?.content ?? []
  if (!Array.isArray(rows)) throw new Error('Template list response is invalid')
  return rows.map(normalizeTemplate)
}

export async function listSDUITemplates() {
  return normalizeList(await readResponse(await request(TEMPLATES_URL, { headers: requestHeaders() })))
}

export async function getSDUITemplate(id: string): Promise<SavedSchema> {
  const url = `${TEMPLATES_URL}/${encodeURIComponent(id)}`
  const [detail, rawJson] = await Promise.all([
    request(url, { headers: requestHeaders() }).then(readResponse),
    request(`${url}/json`, { headers: requestHeaders() }).then(readResponse),
  ])
  const template = normalizeTemplate(detail)
  return { ...template, id: template.id || id, tree: schemaJson(rawJson) }
}

/** Shown in the version history. `author` is self-reported: the templates API has no auth. */
export interface SaveNote { summary: string; author?: string }
// Set by the versions call: `change_summary` / `author` are only sent once the server is known to keep history,
// so an older server, which rejects any field but name and schema, never sees them.
let serverKeepsHistory = false
const withNote = (payload: object, note?: SaveNote) => note && serverKeepsHistory ? { ...payload, change_summary: note.summary, ...(note.author ? { author: note.author } : {}) } : payload

export async function createSDUITemplate(name: string, tree: unknown, note?: SaveNote): Promise<SavedSchema> {
  const payload = withNote({ name, schema: tree }, note)
  const template = normalizeTemplate(await readResponse(await request(TEMPLATES_URL, { method: 'POST', headers: requestHeaders(true), body: JSON.stringify(payload) })))
  return { ...template, name: template.name || name, tree: template.tree ?? tree }
}

export async function updateSDUITemplate(id: string, name: string, tree: unknown, note?: SaveNote): Promise<SavedSchema> {
  const payload = withNote({ name, schema: tree }, note)
  const template = normalizeTemplate(await readResponse(await request(`${TEMPLATES_URL}/${encodeURIComponent(id)}`, { method: 'PUT', headers: requestHeaders(true), body: JSON.stringify(payload) })))
  return { ...template, id: template.id || id, name: template.name || name, tree: template.tree ?? tree }
}

export async function deleteSDUITemplate(id: string) {
  await readResponse(await request(`${TEMPLATES_URL}/${encodeURIComponent(id)}`, { method: 'DELETE', headers: requestHeaders() }))
}

function normalizeVersion(value: any): TemplateVersion {
  const author = value.created_by ?? value.createdBy
  const date = value.created_at ?? value.createdAt
  return {
    version: value.version == null ? undefined : Number(value.version),
    name: value.name ?? '',
    summary: value.change_summary ?? value.changeSummary ?? value.summary ?? '',
    savedAt: date ? new Date(date).getTime() : 0,
    author: typeof author === 'string' ? author : author?.email || author?.username || undefined,
    origin: 'server',
  }
}

export interface TemplateHistory {
  versions: TemplateVersion[]
  /** `server`: from the API; `local`: the API has no history yet; `offline`: the API failed, `error` says why. */
  source: 'server' | 'local' | 'offline'
  error?: string
}

/** Saved versions, newest first. Plain fetch, not `request`: a missing endpoint is expected and must not toast. */
export async function listSDUITemplateVersions(id: string): Promise<TemplateHistory> {
  const local = loadLocalVersions(id)
  try {
    const response = await fetch(`${TEMPLATES_URL}/${encodeURIComponent(id)}/versions`, { headers: requestHeaders(), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    if ([404, 405, 501].includes(response.status)) return { versions: local, source: 'local' }
    const value = unwrapPayload(await readResponse(response))
    const rows = Array.isArray(value) ? value : value?.items ?? value?.versions ?? []
    if (!Array.isArray(rows)) throw new Error('Version list response is invalid')
    serverKeepsHistory = true
    return { versions: mergeVersions(rows.map(normalizeVersion), local), source: 'server' }
  } catch (reason) {
    return { versions: local, source: 'offline', error: reason instanceof Error ? reason.message : 'Could not load history' }
  }
}

/** The SDUI JSON saved in one server version. */
export async function getSDUITemplateVersionSchema(id: string, version: number): Promise<unknown> {
  const payload = await readResponse(await request(`${TEMPLATES_URL}/${encodeURIComponent(id)}/versions/${version}`, { headers: requestHeaders() }))
  const value = payload?.version ?? unwrapPayload(payload)
  return value?.schema
}

export function useSDUITemplates() {
  const [savedSchemas, setSavedSchemas] = useState<SavedSchema[]>([])
  const [cloudStatus, setCloudStatus] = useState<'loading' | 'connected' | 'error'>('loading')
  const [error, setError] = useState('')
  const refresh = useCallback(async () => {
    setCloudStatus('loading')
    try { setSavedSchemas(await listSDUITemplates()); setCloudStatus('connected'); setError('') }
    catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Could not load templates'
      setCloudStatus('error'); setError(message); notifyRequestError(message)
    }
  }, [])
  useEffect(() => {
    const reload = () => { void refresh() }
    void refresh(); window.addEventListener(TEMPLATE_CHANGED_EVENT, reload)
    return () => window.removeEventListener(TEMPLATE_CHANGED_EVENT, reload)
  }, [refresh])
  return { savedSchemas, setSavedSchemas, cloudStatus, error, refresh }
}
