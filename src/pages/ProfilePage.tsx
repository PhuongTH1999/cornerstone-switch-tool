import { Fragment } from 'react'
import { displayName, useAuth } from '../context/AuthContext'
import { LEVEL_LABEL, ROLE_LABEL, levelRank } from '../lib/hubApi'
import '../styles/profile.scss'

// Read-only: the Google account and what it can use. Permissions are changed by the owner.
export default function ProfilePage() {
  const { user, session } = useAuth()
  if (!user || !session) return null

  return (
    <main className="page page-narrow profile">
      <header className="page-header">
        <h1 className="page-title">Tài khoản và quyền</h1>
        <p className="page-lead">Thông tin lấy từ tài khoản Google. Quyền do owner cấp.</p>
      </header>

      <section className="section" aria-labelledby="profile-account">
        <div className="section-head">
          <h2 id="profile-account" className="section-title">Tài khoản</h2>
        </div>
        <dl className="data-list panel">
          <dt>Tên</dt>
          <dd>{displayName(user)}</dd>
          <dt>Email</dt>
          <dd className="mono">{user.email}</dd>
          <dt>Vai trò</dt>
          <dd><span className={`badge badge-${user.hub_role}`}>{ROLE_LABEL[user.hub_role]}</span></dd>
          <dt>Hết hạn</dt>
          <dd>{user.expires_at ? new Date(user.expires_at).toLocaleDateString('vi-VN') : 'Không hết hạn'}</dd>
        </dl>
      </section>

      <section className="section" aria-labelledby="profile-access">
        <div className="section-head">
          <h2 id="profile-access" className="section-title">Quyền theo domain</h2>
        </div>
        <dl className="data-list panel">
          {session.modules.map(module => {
            const level = session.access[module.id] ?? 'none'
            const tools = session.tools.filter(tool => tool.module_id === module.id && levelRank(level) >= levelRank(tool.min_level))
            return (
              <Fragment key={module.id}>
                <dt>{module.name}</dt>
                <dd>
                  <strong>{LEVEL_LABEL[level]}</strong>
                  {tools.length > 0 && <span className="text-muted"> · {tools.map(tool => tool.name).join(', ')}</span>}
                </dd>
              </Fragment>
            )
          })}
        </dl>
      </section>
    </main>
  )
}
