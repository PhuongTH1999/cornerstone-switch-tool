import { useState } from 'react'
import { hubApi, type AccessRequest, type HubModule, type Level } from '../../lib/hubApi'
import { requestErrorMessage } from '../../lib/http'
import { Avatar, ModuleLevels, formatDateTime, isHubAdmin, memberName, type Actor } from './shared'

function RequestCard({ request, modules, actor, onDone }: { request: AccessRequest, modules: HubModule[], actor: Actor, onDone: (message: string) => void }) {
  // Hub admins may grant any module; a module manager only modules that were asked for and that they manage.
  const usable = modules.filter(module => isHubAdmin(actor.hub_role) || (actor.managed.includes(module.id) && request.modules.includes(module.id)))
  // Start from what they asked for, at "view", limited to modules this actor can grant.
  const [access, setAccess] = useState<Record<string, Level>>(() =>
    Object.fromEntries(request.modules.filter(id => usable.some(m => m.id === id)).map(id => [id, 'view' as Level])))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const asked = request.modules.map(id => modules.find(m => m.id === id)?.name ?? id).join(', ')
  const granted = Object.values(access).some(level => level !== 'none')

  const act = async (kind: 'approve' | 'reject') => {
    setBusy(true)
    setError('')
    try {
      if (kind === 'approve') {
        await hubApi.approve(request.id, { access: Object.fromEntries(Object.entries(access).filter(([, l]) => l !== 'none')), expires_at: null })
        onDone(`Đã duyệt ${memberName(request)}`)
      } else {
        await hubApi.reject(request.id)
        onDone(`Đã từ chối ${memberName(request)}`)
      }
    } catch (err) {
      setError(requestErrorMessage(err))
      setBusy(false)
    }
  }

  return (
    <li className="panel request-card">
      <div className="request-head">
        <Avatar member={request} size={40} />
        <div className="request-who">
          <strong>{memberName(request)}</strong>
          <span className="mono">{request.email}</span>
        </div>
        <span className="text-muted">{formatDateTime(request.created_at)}</span>
      </div>
      <dl className="data-list request-facts">
        <dt>Xin dùng</dt><dd>{asked}</dd>
        {request.reason && <><dt>Lý do</dt><dd>{request.reason}</dd></>}
      </dl>
      <ModuleLevels modules={usable} actor={actor} value={access} onChange={setAccess} />
      {error && <p className="notice notice-danger" role="alert">{error}</p>}
      <div className="request-actions">
        <button type="button" className="btn btn-ghost" onClick={() => act('reject')} disabled={busy}>Từ chối</button>
        <button type="button" className="btn btn-primary" onClick={() => act('approve')} disabled={busy || !granted}>Duyệt và cấp quyền</button>
      </div>
    </li>
  )
}

export default function RequestsTab({ requests, modules, actor, onDone }: { requests: AccessRequest[], modules: HubModule[], actor: Actor, onDone: (message: string) => void }) {
  if (requests.length === 0) return <p className="members-empty">Không có yêu cầu nào đang chờ duyệt.</p>
  return (
    <ul className="request-list">
      {requests.map(request => <RequestCard key={request.id} request={request} modules={modules} actor={actor} onDone={onDone} />)}
    </ul>
  )
}
