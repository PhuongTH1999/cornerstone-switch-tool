import { useEffect, useRef, useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { displayName, useAuth } from '../context/AuthContext'
import { hubApi, type HubModule, type Session } from '../lib/hubApi'
import { requestErrorMessage } from '../lib/http'
import { GOOGLE_CLIENT_ID, loadGoogleIdentity } from '../lib/googleIdentity'
import '../styles/login.scss'

// Login, option B: brand panel with the modules on the left, sign-in on the right.
// After Google sign-in, people who are not active members see the access-request states here.

const FALLBACK_MODULES: (Pick<HubModule, 'id' | 'name'> & { status?: HubModule['status'] })[] = [
  { id: 'cornerstone', name: 'Cornerstone' },
  { id: 'promotion', name: 'Promotion' },
  { id: 'automation', name: 'Automation' },
  { id: 'miniapp', name: 'Miniapp' },
]
const MODULE_DESC: Record<string, string> = {
  cornerstone: 'Flow rules, Dev Tools, Docs',
  promotion: 'Voucher, điều kiện khuyến mãi',
  automation: 'Test UI tự động',
  miniapp: 'Deeplink, version',
}
const STATUS_LABEL: Record<HubModule['status'], string> = { live: 'Live', beta: 'Beta', planned: 'Sắp ra mắt' }
const POLL_MS = 30_000

const formatDate = (iso: string) => new Date(iso).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

function GoogleButton({ onCredential }: { onCredential: (credential: string) => void }) {
  const holder = useRef<HTMLDivElement>(null)
  const callback = useRef(onCredential)
  callback.current = onCredential
  const [error, setError] = useState('')

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) return
    let cancelled = false
    loadGoogleIdentity().then(google => {
      if (cancelled || !holder.current) return
      google.initialize({ client_id: GOOGLE_CLIENT_ID!, callback: response => callback.current(response.credential), ux_mode: 'popup' })
      google.renderButton(holder.current, { theme: 'outline', size: 'large', text: 'continue_with', shape: 'rectangular', width: Math.min(holder.current.clientWidth || 380, 400), locale: 'vi' })
    }).catch(err => !cancelled && setError(err.message))
    return () => { cancelled = true }
  }, [])

  if (!GOOGLE_CLIENT_ID) {
    return <p className="notice notice-danger" role="alert">Chưa cấu hình Google Sign-In. Thêm <code>VITE_GOOGLE_CLIENT_ID</code> vào file <code>.env.local</code>.</p>
  }
  return (
    <>
      <div ref={holder} className="login-google" />
      {error && <p className="notice notice-danger" role="alert">{error}</p>}
    </>
  )
}

function Identity({ session, onLogout }: { session: Session, onLogout: () => void }) {
  const { identity } = session
  return (
    <div className="login-identity">
      {identity.picture
        ? <img src={identity.picture} alt="" width="40" height="40" referrerPolicy="no-referrer" />
        : <span className="login-avatar" aria-hidden="true">{displayName(identity).charAt(0).toUpperCase()}</span>}
      <span className="login-identity-text">
        <strong>{displayName(identity)}</strong>
        <span className="mono">{identity.email}</span>
      </span>
      <button type="button" className="btn btn-ghost btn-sm" onClick={onLogout}>Dùng tài khoản khác</button>
    </div>
  )
}

function RequestForm({ session, onSent }: { session: Session, onSent: () => Promise<void> }) {
  const previous = session.request
  const [picked, setPicked] = useState<string[]>(() => previous?.modules ?? [])
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const toggle = (id: string) => setPicked(current => current.includes(id) ? current.filter(x => x !== id) : [...current, id])
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (picked.length === 0) { setError('Hãy chọn ít nhất một domain.'); return }
    setBusy(true)
    setError('')
    try {
      await hubApi.requestAccess(picked, reason.trim())
      await onSent()
    } catch (err) {
      setError(requestErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="login-request" onSubmit={submit}>
      <fieldset>
        <legend>Bạn cần dùng domain nào?</legend>
        {session.modules.map(module => {
          const planned = module.status === 'planned'
          return (
            <label key={module.id} className={`login-check${picked.includes(module.id) ? ' is-on' : ''}${planned ? ' is-off' : ''}`}>
              <input type="checkbox" checked={picked.includes(module.id)} disabled={planned || busy} onChange={() => toggle(module.id)} />
              <span>{module.name}</span>
              {planned && <span className="login-check-note">Chưa mở</span>}
            </label>
          )
        })}
      </fieldset>
      <div className="form-group">
        <label htmlFor="request-reason">Lý do <span className="text-muted">(không bắt buộc)</span></label>
        <textarea id="request-reason" rows={2} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} placeholder="Ví dụ: QC cho release 5.12, cần xem Flow rules." />
      </div>
      {error && <p className="notice notice-danger" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>{busy ? 'Đang gửi…' : 'Gửi yêu cầu'}</button>
    </form>
  )
}

function Pending({ session, onChange }: { session: Session, onChange: () => Promise<void> }) {
  const request = session.request!
  const [busy, setBusy] = useState(false)
  const names = request.modules.map(id => session.modules.find(m => m.id === id)?.name ?? id).join(', ')
  const cancel = async () => {
    setBusy(true)
    try { await hubApi.cancelRequest(); await onChange() } catch { /* toast shown */ } finally { setBusy(false) }
  }
  return (
    <div className="login-state">
      <span className="login-state-icon is-success" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5L20 7" /></svg></span>
      <h2>Đã gửi yêu cầu</h2>
      <p>Owner sẽ xem và cấp quyền. Trang này tự kiểm tra lại mỗi 30 giây.</p>
      <dl className="login-facts">
        <dt>Domain</dt><dd>{names}</dd>
        <dt>Gửi lúc</dt><dd>{formatDate(request.created_at)}</dd>
      </dl>
      <button type="button" className="btn btn-outline" onClick={cancel} disabled={busy}>Huỷ yêu cầu</button>
    </div>
  )
}

export default function LoginPage() {
  const { session, isAuthenticated, isLoading, signInWithGoogle, refresh, logout } = useAuth()
  const location = useLocation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = session?.request?.status === 'pending'

  // While waiting for approval, check again now and then.
  useEffect(() => {
    if (!pending) return
    const timer = window.setInterval(() => { refresh().catch(() => {}) }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [pending, refresh])

  if (isLoading) return <main className="login-page"><p className="login-loading" role="status">Đang tải…</p></main>
  if (isAuthenticated) {
    const from = (location.state as { from?: string } | null)?.from
    return <Navigate to={from && from !== '/login' ? from : '/'} replace />
  }

  const onCredential = async (credential: string) => {
    setBusy(true)
    setError('')
    try {
      await signInWithGoogle(credential)
    } catch (err) {
      setError(requestErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const modules: typeof FALLBACK_MODULES = session?.modules.length ? session.modules : FALLBACK_MODULES
  const state = session?.state

  return (
    <main className="login-page">
      <section className="login-brand" aria-label="Giới thiệu App Hub">
        <div className="login-brand-name">
          <span className="login-brand-mark" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>
          </span>
          App Hub
        </div>
        <div className="login-brand-text">
          <h1>Một tài khoản, mọi công cụ của App Team</h1>
          <p>Owner cấp quyền theo từng domain. Bạn chỉ thấy những domain và công cụ mình được dùng.</p>
        </div>
        <ul className="login-modules">
          {modules.map(module => (
            <li key={module.id}>
              <strong>{module.name}{module.status && module.status !== 'live' && <span> · {STATUS_LABEL[module.status]}</span>}</strong>
              <span>{MODULE_DESC[module.id] ?? ''}</span>
            </li>
          ))}
        </ul>
        <p className="login-brand-foot">Công cụ nội bộ MoMo</p>
      </section>

      <section className={`login-panel${busy ? ' is-busy' : ''}`}>
        <div className="login-panel-inner">
          {!session && (
            <>
              <div>
                <h2 className="login-title">Đăng nhập</h2>
                <p className="text-muted">Dùng tài khoản Google bất kỳ mà owner đã thêm vào hub.</p>
              </div>
              <GoogleButton onCredential={onCredential} />
              {error && <p className="notice notice-danger" role="alert">{error}</p>}
              <ol className="login-steps">
                <li><span>1</span>Đăng nhập bằng tài khoản Google.</li>
                <li><span>2</span>Lần đầu: gửi yêu cầu truy cập, chọn domain cần dùng.</li>
                <li><span>3</span>Owner duyệt và cấp quyền.</li>
              </ol>
              <p className="login-foot">Không dùng mật khẩu riêng. Phiên đăng nhập hết hạn sau 7 ngày.</p>
            </>
          )}

          {session && (
            <>
              <Identity session={session} onLogout={logout} />
              {pending ? (
                <Pending session={session} onChange={refresh} />
              ) : (
                <>
                  {state === 'expired' && (
                    <div className="notice" role="status"><strong>Quyền truy cập đã hết hạn</strong>{session.user?.expires_at && ` từ ${formatDate(session.user.expires_at)}`}. Gửi yêu cầu để owner cấp lại.</div>
                  )}
                  {state === 'disabled' && (
                    <div className="notice" role="status"><strong>Tài khoản đang bị tạm khoá.</strong> Gửi yêu cầu để owner mở lại.</div>
                  )}
                  {session.request?.status === 'rejected' && (
                    <div className="notice notice-danger" role="status">Yêu cầu trước đã bị từ chối. Bạn có thể gửi lại kèm lý do.</div>
                  )}
                  <div>
                    <h2 className="login-title">{state === 'not_member' ? 'Gửi yêu cầu truy cập' : 'Xin cấp lại quyền'}</h2>
                    <p className="text-muted">Tài khoản này chưa có quyền dùng App Hub.</p>
                  </div>
                  <RequestForm session={session} onSent={refresh} />
                </>
              )}
            </>
          )}
        </div>
      </section>
    </main>
  )
}
