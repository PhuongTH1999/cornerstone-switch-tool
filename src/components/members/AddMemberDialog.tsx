import { useMemo, useState } from 'react'
import { hubApi, type HubModule, type Level } from '../../lib/hubApi'
import { requestErrorMessage } from '../../lib/http'
import { Dialog, ModuleLevels, expiryFromDate, isHubAdmin, todayInput, type Actor } from './shared'

const emailPattern = /^[^\s@,;]{1,64}@[^\s@,;]{1,190}\.[^\s@,;]{2,}$/

interface Preset { id: string, name: string, access: (modules: HubModule[]) => Record<string, Level> }
const PRESETS: Preset[] = [
  { id: 'dev-cns', name: 'Dev Cornerstone', access: () => ({ cornerstone: 'edit' }) },
  { id: 'view-cns', name: 'Chỉ xem Cornerstone', access: () => ({ cornerstone: 'view' }) },
  { id: 'view-all', name: 'Chỉ xem mọi domain', access: modules => Object.fromEntries(modules.map(m => [m.id, 'view' as Level])) },
]

export default function AddMemberDialog({ modules, actor, onClose, onDone }: {
  modules: HubModule[]
  actor: Actor
  onClose: () => void
  onDone: (message: string) => void
}) {
  const [raw, setRaw] = useState('')
  const [role, setRole] = useState<'member' | 'admin'>('member')
  const [access, setAccess] = useState<Record<string, Level>>({})
  const [preset, setPreset] = useState('')
  const [expiry, setExpiry] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const emails = useMemo(() => [...new Set(raw.split(/[\s,;]+/).map(e => e.trim().toLowerCase()).filter(Boolean))], [raw])
  const invalid = emails.filter(email => !emailPattern.test(email))
  const granted = Object.values(access).some(level => level !== 'none')
  const ready = emails.length > 0 && invalid.length === 0 && (role === 'admin' || granted || isHubAdmin(actor.hub_role))
  const usable = modules.filter(module => isHubAdmin(actor.hub_role) || actor.managed.includes(module.id))

  const applyPreset = (item: Preset) => {
    setPreset(item.id)
    const next = item.access(modules)
    setAccess(Object.fromEntries(Object.entries(next).filter(([id]) => usable.some(m => m.id === id))))
  }

  const submit = async () => {
    if (!ready || busy) return
    setBusy(true)
    setError('')
    try {
      const cleaned = Object.fromEntries(Object.entries(access).filter(([, level]) => level !== 'none'))
      const result = await hubApi.addMembers({ emails, hub_role: role, access: role === 'admin' ? {} : cleaned, expires_at: expiryFromDate(expiry) })
      const parts = [`Đã thêm ${result.added.length} người`]
      if (result.skipped.length) parts.push(`bỏ qua ${result.skipped.length} email đã có`)
      onDone(parts.join(', '))
    } catch (err) {
      setError(requestErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      title="Thêm thành viên"
      lead="Người được thêm đăng nhập bằng Google là dùng được ngay. Email Google nào cũng được."
      onClose={onClose}
      footer={<>
        <span className="text-muted">{emails.length ? `Sẽ thêm ${emails.length} người` : ''}</span>
        <button type="button" className="btn btn-outline" onClick={onClose}>Huỷ</button>
        <button type="button" className="btn btn-primary" onClick={submit} disabled={!ready || busy}>{busy ? 'Đang thêm…' : emails.length > 1 ? `Thêm ${emails.length} người` : 'Thêm'}</button>
      </>}
    >
      <div className="form-stack">
        <div className="form-group">
          <label htmlFor="add-emails">Email</label>
          <textarea id="add-emails" rows={2} value={raw} onChange={e => setRaw(e.target.value)} placeholder="Dán một hoặc nhiều email, cách nhau bằng dấu phẩy hoặc xuống dòng" />
          {invalid.length > 0
            ? <p className="field-hint members-error">Email không hợp lệ: {invalid.join(', ')}</p>
            : <p className="field-hint">Email đã có trong hub sẽ được bỏ qua.</p>}
        </div>

        {actor.hub_role === 'owner' && (
          <fieldset className="members-fieldset">
            <legend>Vai trò</legend>
            <div className="segmented" role="group" aria-label="Vai trò">
              <button type="button" aria-pressed={role === 'member'} onClick={() => setRole('member')}>Thành viên</button>
              <button type="button" aria-pressed={role === 'admin'} onClick={() => setRole('admin')}>Admin (mọi domain)</button>
            </div>
          </fieldset>
        )}

        {role === 'member' && (
          <>
            <fieldset className="members-fieldset">
              <legend>Mẫu quyền</legend>
              <div className="members-presets">
                {PRESETS.map(item => (
                  <button key={item.id} type="button" className={`btn btn-sm ${preset === item.id ? 'btn-primary' : 'btn-outline'}`} aria-pressed={preset === item.id} onClick={() => applyPreset(item)}>{item.name}</button>
                ))}
              </div>
            </fieldset>
            <div className="form-group">
              <span className="members-label">Quyền theo domain</span>
              <ModuleLevels modules={usable} actor={actor} value={access} onChange={next => { setAccess(next); setPreset('') }} />
            </div>
          </>
        )}

        <div className="form-group members-inline">
          <label htmlFor="add-expiry">Hết hạn</label>
          <input id="add-expiry" type="date" min={todayInput()} value={expiry} onChange={e => setExpiry(e.target.value)} />
          <span className="field-hint">Để trống nếu không hết hạn.</span>
        </div>

        {error && <p className="notice notice-danger" role="alert">{error}</p>}
      </div>
    </Dialog>
  )
}
