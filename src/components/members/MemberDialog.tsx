import { useState } from 'react'
import { hubApi, ROLE_LABEL, type Member } from '../../lib/hubApi'
import { requestErrorMessage } from '../../lib/http'
import { Avatar, Dialog, dateInputValue, expiryFromDate, formatDateTime, memberName, todayInput, type Actor } from './shared'

/** Edit one member: hub role (owner only), status, expiry, remove. */
export default function MemberDialog({ member, actor, onClose, onDone }: {
  member: Member
  actor: Actor
  onClose: () => void
  onDone: (message: string) => void
}) {
  const [role, setRole] = useState(member.hub_role)
  const [active, setActive] = useState(member.status === 'active')
  const [expiry, setExpiry] = useState(dateInputValue(member.expires_at))
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const canRole = actor.hub_role === 'owner' && member.hub_role !== 'owner'

  const save = async () => {
    const patch: Parameters<typeof hubApi.updateMember>[1] = {}
    if (canRole && role !== member.hub_role) patch.hub_role = role
    if ((member.status === 'active') !== active) patch.status = active ? 'active' : 'disabled'
    if (expiry !== dateInputValue(member.expires_at)) patch.expires_at = expiryFromDate(expiry)
    if (Object.keys(patch).length === 0) { onClose(); return }
    setBusy(true)
    setError('')
    try {
      await hubApi.updateMember(member.id, patch)
      onDone(`Đã cập nhật ${memberName(member)}`)
    } catch (err) {
      setError(requestErrorMessage(err))
      setBusy(false)
    }
  }

  const remove = async () => {
    setBusy(true)
    setError('')
    try {
      await hubApi.removeMember(member.id)
      onDone(`Đã gỡ ${memberName(member)} khỏi hub`)
    } catch (err) {
      setError(requestErrorMessage(err))
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={memberName(member)}
      lead={member.email}
      onClose={onClose}
      footer={confirmRemove ? <>
        <span className="members-error">Gỡ {memberName(member)} và mọi quyền của họ?</span>
        <button type="button" className="btn btn-outline" onClick={() => setConfirmRemove(false)} disabled={busy}>Không</button>
        <button type="button" className="btn btn-danger" onClick={remove} disabled={busy}>Gỡ khỏi hub</button>
      </> : <>
        <button type="button" className="btn btn-ghost members-remove" onClick={() => setConfirmRemove(true)} disabled={busy}>Gỡ khỏi hub</button>
        <button type="button" className="btn btn-outline" onClick={onClose}>Huỷ</button>
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu thay đổi'}</button>
      </>}
    >
      <div className="form-stack">
        <div className="members-who">
          <Avatar member={member} size={40} />
          <span className="text-muted">
            Thêm bởi {member.created_by ?? 'không rõ'}{member.created_at && ` · ${formatDateTime(member.created_at)}`}
            {member.last_login_at ? <><br />Đăng nhập gần nhất {formatDateTime(member.last_login_at)}</> : <><br />Chưa đăng nhập lần nào</>}
          </span>
        </div>

        {canRole && (
          <fieldset className="members-fieldset">
            <legend>Vai trò</legend>
            <div className="segmented" role="group" aria-label="Vai trò">
              {(['member', 'admin'] as const).map(value => (
                <button key={value} type="button" aria-pressed={role === value} onClick={() => setRole(value)}>{ROLE_LABEL[value]}</button>
              ))}
            </div>
          </fieldset>
        )}

        <label className="members-toggle">
          <input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} />
          <span>Đang hoạt động <span className="text-muted">(bỏ chọn để tạm khoá, giữ nguyên quyền)</span></span>
        </label>

        <div className="form-group members-inline">
          <label htmlFor="member-expiry">Hết hạn</label>
          <input id="member-expiry" type="date" min={todayInput()} value={expiry} onChange={e => setExpiry(e.target.value)} />
          {expiry && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setExpiry('')}>Không hết hạn</button>}
        </div>

        {error && <p className="notice notice-danger" role="alert">{error}</p>}
      </div>
    </Dialog>
  )
}
