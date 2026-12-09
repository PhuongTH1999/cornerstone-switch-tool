import { useState, useEffect } from 'react'
import { useAuth } from '../context/AuthContext'
import { apiClient as axios, requestErrorMessage } from '../lib/http'
import API_BASE_URL from '../config/api'
import '../styles/admin.scss'

interface UserItem {
  id: string
  username: string
  email: string
  role: string
}

export default function AdminPanel() {
  const { user } = useAuth()
  const [users, setUsers] = useState<UserItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [newUserEmail, setNewUserEmail] = useState('')
  const [selectedRole, setSelectedRole] = useState('guest')
  const [mutating, setMutating] = useState(false)
  const [successMessage, setSuccessMessage] = useState('')

  useEffect(() => {
    if (user?.role === 'owner') void fetchAllUsers()
  }, [user?.role])

  const fetchAllUsers = async () => {
    setIsLoading(true)
    try {
      const res = await axios.get(`${API_BASE_URL}/admin/users`)
      const fetchedUsers = res.data.users || []

      // Transform database users to UI format
      const transformedUsers: UserItem[] = fetchedUsers.map((u: any) => ({
        id: u.id,
        username: u.username,
        email: u.email,
        role: u.role,
      }))

      setUsers(transformedUsers)
    } catch (err) {
      console.error('Failed to fetch users:', err)
      setUsers([])
    } finally {
      setIsLoading(false)
    }
  }

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newUserEmail || mutating) return
    setMutating(true)

    try {
      await axios.post(`${API_BASE_URL}/admin/update-user-role`, {
        user_id: newUserEmail,
        new_role: selectedRole,
        notes: 'Added by owner',
      })

      // Show success message
      setSuccessMessage('User added')
      setTimeout(() => setSuccessMessage(''), 3000)

      // Add to local list
      const newUser: UserItem = {
        id: newUserEmail,
        username: newUserEmail.split('@')[0],
        email: newUserEmail,
        role: selectedRole,
      }

      setUsers(current => [...current, newUser])
      setNewUserEmail('')
      setSelectedRole('guest')
    } catch (err: any) {
      console.error(requestErrorMessage(err))
    } finally {
      setMutating(false)
    }
  }

  const handleUpdateRole = async (userId: string, newRole: string) => {
    if (mutating) return
    setMutating(true)
    try {
      await axios.post(`${API_BASE_URL}/admin/update-user-role`, {
        user_id: userId,
        new_role: newRole,
      })

      // Update local list
      setUsers(
        current => current.map((u) =>
          u.id === userId ? { ...u, role: newRole } : u
        )
      )

      setSuccessMessage('Role updated')
      setTimeout(() => setSuccessMessage(''), 2000)
    } catch (err: any) {
      console.error(requestErrorMessage(err))
    } finally {
      setMutating(false)
    }
  }

  if (user?.role !== 'owner') {
    return (
      <main className="page page-narrow">
        <header className="page-header">
          <h1 className="page-title">Access denied</h1>
          <p className="page-lead">Only owners can open this page. Ask an owner if you need access.</p>
        </header>
      </main>
    )
  }

  return (
    <main className="page admin">
      {successMessage && <div className="toast" role="status">{successMessage}</div>}

      <header className="page-header">
        <h1 className="page-title">Owner dashboard</h1>
        <p className="page-lead">Manage users and their roles.</p>
      </header>

      <section className="section" aria-labelledby="admin-members">
        <div className="section-head">
          <h2 id="admin-members" className="section-title">Members and roles</h2>
          {!isLoading && <span className="text-muted">{users.length} members</span>}
        </div>

        <form onSubmit={handleAddUser} className="panel admin-add">
          <div className="form-group admin-add-email">
            <label htmlFor="admin-new-user">User email or ID</label>
            <input id="admin-new-user" type="text" value={newUserEmail} onChange={(e) => setNewUserEmail(e.target.value)} placeholder="name@mservice.com.vn" />
          </div>
          <div className="form-group">
            <label htmlFor="admin-new-role">Role</label>
            <select id="admin-new-role" value={selectedRole} onChange={(e) => setSelectedRole(e.target.value)}>
              <option value="guest">Guest</option>
              <option value="admin">Admin</option>
            </select>
          </div>
          <button type="submit" className="btn btn-primary" disabled={mutating || !newUserEmail}>
            {mutating ? 'Saving…' : 'Add user'}
          </button>
        </form>

        {isLoading ? (
          <p className="admin-state" role="status">Loading users…</p>
        ) : users.length === 0 ? (
          <p className="admin-state">No users yet. Add the first one with the form above.</p>
        ) : (
          <div className="panel users-table">
            <table>
              <thead>
                <tr>
                  <th scope="col">Username</th>
                  <th scope="col">Email</th>
                  <th scope="col">Role</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td><strong>{u.username}</strong></td>
                    <td>{u.email}</td>
                    <td>
                      <select
                        disabled={mutating}
                        value={u.role}
                        onChange={(e) => handleUpdateRole(u.id, e.target.value)}
                        className="role-select"
                        aria-label={`Role of ${u.username}`}
                      >
                        <option value="guest">Guest</option>
                        <option value="admin">Admin</option>
                        <option value="owner">Owner</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="section admin-roles" aria-labelledby="admin-role-levels">
        <div className="section-head">
          <h2 id="admin-role-levels" className="section-title">Role levels</h2>
        </div>
        <dl className="data-list">
          <dt>Owner</dt>
          <dd>Full system access. Can manage users and assign roles.</dd>
          <dt>Admin</dt>
          <dd>Full access to all features and configurations.</dd>
          <dt>Guest</dt>
          <dd>Limited access. Can view but not edit settings.</dd>
        </dl>
      </section>
    </main>
  )
}
