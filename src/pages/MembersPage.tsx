import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { hubApi, LEVEL_LABEL, ROLE_LABEL, type AccessRequest, type AuditEntry, type Level, type MembersResponse } from '../lib/hubApi'
import { requestErrorMessage } from '../lib/http'
import Icon from '../components/Icon'
import AddMemberDialog from '../components/members/AddMemberDialog'
import MemberDialog from '../components/members/MemberDialog'
import RequestsTab from '../components/members/RequestsTab'
import { Avatar, LevelSelect, canManageMember, formatDateTime, isHubAdmin, levelChoices, memberName, type Actor } from '../components/members/shared'
import '../styles/members.scss'

// Members and permissions, option A: a matrix of members × modules, one level per cell.

type Tab = 'members' | 'requests' | 'audit'

const STATE_TAG: Record<string, { label: string, className: string }> = {
  expired: { label: 'Hết hạn', className: 'tag tag-warning' },
  disabled: { label: 'Tạm khoá', className: 'tag' },
}
const ACTION_LABEL: Record<string, string> = {
  'owner.bootstrap': 'Trở thành owner',
  'member.add': 'Thêm thành viên',
  'member.update': 'Sửa thành viên',
  'member.remove': 'Gỡ thành viên',
  'member.reactivate': 'Cấp lại quyền',
  'access.set': 'Đổi quyền',
  'request.create': 'Gửi yêu cầu',
  'request.reject': 'Từ chối yêu cầu',
}

function auditDetail(entry: AuditEntry): string {
  const detail = entry.detail ?? {}
  if (entry.action === 'access.set') return `${detail.module}: ${LEVEL_LABEL[detail.from as Level] ?? detail.from} → ${LEVEL_LABEL[detail.to as Level] ?? detail.to}`
  if (entry.action === 'request.create' && Array.isArray(detail.modules)) return detail.modules.join(', ')
  if (entry.action === 'member.add' || entry.action === 'member.reactivate') {
    const access = Object.entries((detail.access ?? {}) as Record<string, Level>).map(([m, l]) => `${m}: ${LEVEL_LABEL[l]}`).join(', ')
    return [detail.hub_role === 'admin' ? 'Admin' : '', access].filter(Boolean).join(' · ')
  }
  if (entry.action === 'member.update') {
    return Object.entries(detail).map(([key, value]) => `${key}: ${value ?? 'không'}`).join(', ')
  }
  return ''
}

export default function MembersPage() {
  const { user, refresh: refreshSession } = useAuth()
  const [tab, setTab] = useState<Tab>('members')
  const [data, setData] = useState<MembersResponse | null>(null)
  const [requests, setRequests] = useState<AccessRequest[]>([])
  const [audit, setAudit] = useState<AuditEntry[] | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [toast, setToast] = useState('')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [savingCell, setSavingCell] = useState('')

  const load = useCallback(async () => {
    try {
      const [members, pending] = await Promise.all([hubApi.members(), hubApi.requests()])
      setData(members)
      setRequests(pending)
      setError('')
    } catch (err) {
      setError(requestErrorMessage(err))
    }
  }, [])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (tab === 'audit') hubApi.audit().then(setAudit).catch(err => setError(requestErrorMessage(err)))
  }, [tab])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const actor: Actor | null = data && user ? { id: user.id, hub_role: data.permissions.hub_role, managed: data.permissions.managed } : null
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const members = data?.members ?? []
    return needle ? members.filter(m => m.email.includes(needle) || (m.name ?? '').toLowerCase().includes(needle)) : members
  }, [data, query])

  const done = (message: string) => {
    setAdding(false)
    setEditing(null)
    setToast(message)
    void load()
    void refreshSession().catch(() => {})
  }

  const changeLevel = async (memberId: string, moduleId: string, level: Level) => {
    if (!data) return
    const before = data
    const key = `${memberId}:${moduleId}`
    setSavingCell(key)
    setData({ ...data, members: data.members.map(m => m.id === memberId ? { ...m, access: { ...m.access, [moduleId]: level } } : m) })
    try {
      await hubApi.setLevel(memberId, moduleId, level)
      setToast('Đã lưu quyền')
    } catch {
      setData(before) // the HTTP client already showed the error
    } finally {
      setSavingCell('')
    }
  }

  if (error && !data) {
    return (
      <main className="page members">
        <header className="page-header"><h1 className="page-title">Thành viên & quyền</h1></header>
        <p className="notice notice-danger" role="alert">{error}</p>
      </main>
    )
  }
  if (!data || !actor) return <main className="page members"><p role="status">Đang tải…</p></main>

  const editingMember = data.members.find(m => m.id === editing)

  return (
    <main className="page members">
      {toast && <div className="toast" role="status">{toast}</div>}

      <header className="members-header">
        <div>
          <h1 className="page-title">Thành viên & quyền</h1>
          <p className="page-lead">Mỗi ô là quyền của một người trong một domain. Chọn trong ô để đổi, lưu ngay.</p>
        </div>
        <button type="button" className="btn btn-primary btn-lg" onClick={() => setAdding(true)}>
          <Icon name="plus" size={16} /> Thêm thành viên
        </button>
      </header>

      <div className="tabs" role="tablist" aria-label="Mục quản trị">
        <button type="button" role="tab" aria-selected={tab === 'members'} onClick={() => setTab('members')}>
          Thành viên <span className="text-muted">{data.members.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'requests'} onClick={() => setTab('requests')}>
          Yêu cầu chờ duyệt {requests.length > 0 && <span className="members-count">{requests.length}</span>}
        </button>
        {isHubAdmin(actor.hub_role) && (
          <button type="button" role="tab" aria-selected={tab === 'audit'} onClick={() => setTab('audit')}>Nhật ký thay đổi</button>
        )}
      </div>

      {tab === 'members' && (
        <>
          <div className="members-toolbar">
            <label className="members-search">
              <Icon name="search" size={16} />
              <span className="sr-only">Tìm thành viên</span>
              <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Tìm theo tên hoặc email" />
            </label>
            <ul className="members-legend" aria-label="Ý nghĩa các mức quyền">
              <li><span className="level-chip level-manage">Manager</span>thêm người vào domain</li>
              <li><span className="level-chip level-edit">Chỉnh sửa</span>dùng và sửa</li>
              <li><span className="level-chip level-view">Chỉ xem</span>đọc</li>
            </ul>
          </div>

          <div className="panel members-table">
            <table>
              <thead>
                <tr>
                  <th scope="col">Thành viên</th>
                  <th scope="col">Vai trò hub</th>
                  {data.modules.map(module => <th scope="col" key={module.id}>{module.name}</th>)}
                  <th scope="col"><span className="sr-only">Thao tác</span></th>
                </tr>
              </thead>
              <tbody>
                {visible.map(member => {
                  const tag = STATE_TAG[member.state]
                  return (
                    <tr key={member.id} className={member.state !== 'active' ? 'is-inactive' : undefined}>
                      <th scope="row">
                        <div className="members-person">
                          <Avatar member={member} />
                          <span>
                            <strong>{memberName(member)}{member.id === actor.id && <span className="text-muted"> (bạn)</span>}</strong>
                            <span className="mono">{member.email}</span>
                          </span>
                          {tag && <span className={tag.className}>{tag.label}</span>}
                        </div>
                      </th>
                      <td><span className={`members-role role-${member.hub_role}`}>{ROLE_LABEL[member.hub_role]}</span></td>
                      {data.modules.map(module => {
                        const level = member.access[module.id] ?? 'none'
                        return (
                          <td key={module.id}>
                            <LevelSelect
                              value={level}
                              choices={levelChoices(actor, member, module.id, level)}
                              label={`Quyền của ${memberName(member)} ở ${module.name}`}
                              disabled={savingCell === `${member.id}:${module.id}`}
                              onChange={next => changeLevel(member.id, module.id, next)}
                            />
                          </td>
                        )
                      })}
                      <td className="members-actions">
                        {canManageMember(actor, member) && (
                          <button type="button" className="icon-btn" aria-label={`Sửa ${memberName(member)}`} onClick={() => setEditing(member.id)}>
                            <Icon name="more" size={18} />
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
                {visible.length === 0 && (
                  <tr><td colSpan={data.modules.length + 3} className="members-empty">Không có ai khớp "{query}".</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="field-hint">Owner và Admin có quyền Manager ở mọi domain, không sửa từng ô được. Đổi vai trò, khoá hoặc đặt ngày hết hạn ở nút cuối mỗi dòng.</p>
        </>
      )}

      {tab === 'requests' && <RequestsTab requests={requests} modules={data.modules} actor={actor} onDone={done} />}

      {tab === 'audit' && (
        audit === null ? <p role="status">Đang tải…</p> : audit.length === 0 ? <p className="members-empty">Chưa có thay đổi nào.</p> : (
          <div className="panel members-table">
            <table>
              <thead>
                <tr><th scope="col">Lúc</th><th scope="col">Người làm</th><th scope="col">Việc</th><th scope="col">Đối tượng</th><th scope="col">Chi tiết</th></tr>
              </thead>
              <tbody>
                {audit.map(entry => (
                  <tr key={entry.id}>
                    <td className="nowrap">{formatDateTime(entry.created_at)}</td>
                    <td className="mono">{entry.actor}</td>
                    <td>{ACTION_LABEL[entry.action] ?? entry.action}</td>
                    <td className="mono">{entry.target}</td>
                    <td>{auditDetail(entry)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {adding && <AddMemberDialog modules={data.modules} actor={actor} onClose={() => setAdding(false)} onDone={done} />}
      {editingMember && <MemberDialog member={editingMember} actor={actor} onClose={() => setEditing(null)} onDone={done} />}
    </main>
  )
}
