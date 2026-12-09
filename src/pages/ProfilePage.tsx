import { useState } from 'react'
import { useAuth } from '../context/AuthContext'
import '../styles/profile.scss'

export default function ProfilePage() {
  const { user } = useAuth()
  const [isEditing, setIsEditing] = useState(false)
  const [formData, setFormData] = useState({
    username: user?.username || '',
    email: user?.email || '',
  })

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target
    setFormData(prev => ({ ...prev, [name]: value }))
  }

  const handleSave = () => {
    // TODO: Implement update profile API
    setIsEditing(false)
  }

  return (
    <main className="page page-narrow profile">
      <header className="page-header">
        <h1 className="page-title">My profile</h1>
        <p className="page-lead">Manage your account settings.</p>
      </header>

      <section className="section" aria-labelledby="profile-account">
        <div className="section-head">
          <h2 id="profile-account" className="section-title">Account information</h2>
          {!isEditing && <button type="button" className="btn btn-outline btn-sm" onClick={() => setIsEditing(true)}>Edit</button>}
        </div>

        {isEditing ? (
          <form className="panel form-stack" onSubmit={(event) => { event.preventDefault(); handleSave() }}>
            <div className="form-group">
              <label htmlFor="profile-id">User ID</label>
              <input id="profile-id" type="text" value={user?.id} disabled />
            </div>
            <div className="form-group">
              <label htmlFor="profile-username">Username</label>
              <input id="profile-username" type="text" name="username" value={formData.username} onChange={handleInputChange} />
            </div>
            <div className="form-group">
              <label htmlFor="profile-email">Email</label>
              <input id="profile-email" type="email" name="email" value={formData.email} onChange={handleInputChange} />
            </div>
            <div className="form-actions">
              <button type="submit" className="btn btn-primary">Save changes</button>
              <button type="button" className="btn btn-ghost" onClick={() => setIsEditing(false)}>Cancel</button>
            </div>
          </form>
        ) : (
          <dl className="data-list panel">
            <dt>User ID</dt>
            <dd className="mono">{user?.id}</dd>
            <dt>Username</dt>
            <dd>{user?.username}</dd>
            <dt>Email</dt>
            <dd>{user?.email}</dd>
            <dt>Role</dt>
            <dd><span className={`badge badge-${user?.role}`}>{user?.role}</span></dd>
          </dl>
        )}
      </section>

      <section className="section" aria-labelledby="profile-security">
        <div className="section-head">
          <h2 id="profile-security" className="section-title">Security</h2>
        </div>
        <ul className="panel security-list">
          <li>
            <div>
              <h3>Password</h3>
              <p>Change your password regularly to keep your account secure.</p>
            </div>
            <span className="tag">Coming soon</span>
          </li>
          <li>
            <div>
              <h3>Active sessions</h3>
              <p>See and sign out of your active sessions.</p>
            </div>
            <span className="tag">Coming soon</span>
          </li>
        </ul>
      </section>
    </main>
  )
}
