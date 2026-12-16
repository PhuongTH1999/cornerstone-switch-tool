import { apiClient } from './http'
import API_BASE_URL from '../config/api'

// App Hub access API (be-platform project `hub-access`, mounted at /api/hub).

export type HubRole = 'owner' | 'admin' | 'member'
export type Level = 'none' | 'view' | 'edit' | 'manage'
export type MemberState = 'active' | 'expired' | 'disabled' | 'not_member'

export const LEVELS: Level[] = ['none', 'view', 'edit', 'manage']
export const LEVEL_LABEL: Record<Level, string> = { none: 'Không có', view: 'Chỉ xem', edit: 'Chỉnh sửa', manage: 'Manager' }
export const ROLE_LABEL: Record<HubRole, string> = { owner: 'Owner', admin: 'Admin', member: 'Thành viên' }
export const levelRank = (level: Level) => LEVELS.indexOf(level)

export interface HubModule { id: string, name: string, status: 'live' | 'beta' | 'planned', sort_order: number }
export interface HubTool { id: string, module_id: string, name: string, min_level: Level, sort_order: number }
export interface HubUser {
  id: string
  email: string
  name: string | null
  picture: string | null
  hub_role: HubRole
  status: 'active' | 'disabled'
  expires_at: string | null
  created_by: string | null
  created_at: string
  last_login_at: string | null
}
export interface AccessRequest {
  id: string
  email: string
  name: string | null
  picture: string | null
  modules: string[]
  reason: string | null
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  reviewed_by: string | null
  reviewed_at: string | null
  created_at: string
}
export interface Session {
  identity: { email: string, name: string | null, picture: string | null }
  state: MemberState
  user: HubUser | null
  access: Record<string, Level>
  modules: HubModule[]
  tools: HubTool[]
  request: AccessRequest | null
}
export interface Member extends HubUser { state: MemberState, access: Record<string, Level> }
export interface MembersResponse { members: Member[], modules: HubModule[], permissions: { hub_role: HubRole, managed: string[] } }
export interface AuditEntry { id: number, actor: string, action: string, target: string | null, detail: Record<string, unknown> | null, created_at: string }

// The session token lives in localStorage so it survives reloads. It only proves the Google
// identity; the server checks membership and levels on every request.
export const TOKEN_KEY = 'hub_session_token'
export function readToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY) } catch { return null }
}
export function storeToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch { /* private mode: the session lasts until reload */ }
  if (token) apiClient.defaults.headers.common.Authorization = `Bearer ${token}`
  else delete apiClient.defaults.headers.common.Authorization
}

const hub = (path: string) => `${API_BASE_URL}/hub${path}`

export const hubApi = {
  signIn: async (credential: string) => (await apiClient.post<Session & { token: string }>(hub('/auth/google'), { credential })).data,
  me: async () => (await apiClient.get<Session>(hub('/auth/me'))).data,
  requestAccess: async (modules: string[], reason: string) => (await apiClient.post<{ request: AccessRequest }>(hub('/access-requests'), { modules, reason })).data.request,
  cancelRequest: () => apiClient.delete(hub('/access-requests/mine')),

  members: async () => (await apiClient.get<MembersResponse>(hub('/members'))).data,
  addMembers: async (body: { emails: string[], hub_role: 'admin' | 'member', access: Record<string, Level>, expires_at: string | null }) =>
    (await apiClient.post<{ added: HubUser[], skipped: string[] }>(hub('/members'), body)).data,
  updateMember: async (id: string, patch: Partial<Pick<HubUser, 'hub_role' | 'status' | 'expires_at'>>) =>
    (await apiClient.patch<{ member: HubUser }>(hub(`/members/${encodeURIComponent(id)}`), patch)).data.member,
  setLevel: (id: string, moduleId: string, level: Level) =>
    apiClient.put(hub(`/members/${encodeURIComponent(id)}/access/${encodeURIComponent(moduleId)}`), { level }),
  removeMember: (id: string) => apiClient.delete(hub(`/members/${encodeURIComponent(id)}`)),

  requests: async () => (await apiClient.get<{ requests: AccessRequest[] }>(hub('/access-requests'))).data.requests,
  approve: (id: string, body: { access: Record<string, Level>, expires_at: string | null }) =>
    apiClient.post(hub(`/access-requests/${encodeURIComponent(id)}/approve`), body),
  reject: (id: string) => apiClient.post(hub(`/access-requests/${encodeURIComponent(id)}/reject`)),
  audit: async () => (await apiClient.get<{ entries: AuditEntry[] }>(hub('/audit?limit=100'))).data.entries,
}
