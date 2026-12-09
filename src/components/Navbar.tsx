import { useState } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import '../styles/navbar.scss'
import Icon, { type IconName } from './Icon'

// Same key and default as the pre-paint script in index.html.
const THEME_KEY = 'cornerstone-theme'

function NavIcon({ name }: { name: IconName }) {
  return <Icon name={name} className="navbar-icon" />
}

export default function Navbar() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [isUserDropdownOpen, setIsUserDropdownOpen] = useState(false)
  const [theme, setTheme] = useState(() => document.documentElement.getAttribute('data-theme') || 'light')

  const handleLogout = () => {
    logout()
    navigate('/login')
  }

  const handleNavigate = (path: string) => {
    setIsUserDropdownOpen(false)
    navigate(path)
  }

  const toggleTheme = () => {
    const newTheme = theme === 'light' ? 'dark' : 'light'
    setTheme(newTheme)
    try { localStorage.setItem(THEME_KEY, newTheme) } catch { /* private mode: theme just isn't remembered */ }
    document.documentElement.setAttribute('data-theme', newTheme)
  }

  const initial = user?.username?.charAt(0).toUpperCase()
  const navClass = ({ isActive }: { isActive: boolean }) => `navbar-item${isActive ? ' active' : ''}`

  return (
    <nav className="navbar" aria-label="Điều hướng chính">
      {/* Left: Brand + Navigation */}
      <div className="navbar-left">
        <Link to="/" className="navbar-brand-link" aria-label="Cornerstone, trang giới thiệu">
          <div className="navbar-brand">
            <img src="/assets/logo.svg" alt="" className="navbar-logo" width="32" height="32" />
            <span className="navbar-title">Cornerstone</span>
          </div>
        </Link>

        <NavLink to="/" end className={navClass}><NavIcon name="home" /><span className="navbar-label">Trang chủ</span></NavLink>
        <NavLink to="/tools" className={navClass}><NavIcon name="flow" /><span className="navbar-label">Flow Tools</span></NavLink>
        <NavLink to="/docs" className={navClass}><NavIcon name="docs" /><span className="navbar-label">Docs</span></NavLink>
        <NavLink to="/dev-tools" className={navClass}><NavIcon name="devtools" /><span className="navbar-label">Dev Tools</span></NavLink>
      </div>

      {/* Center: Spacer */}
      <div className="navbar-center"></div>

      {/* Right: Theme + User */}
      <div className="navbar-right">
        <button
          className="navbar-icon-btn"
          onClick={toggleTheme}
          title={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
          aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
        >
          <NavIcon name={theme === 'light' ? 'moon' : 'sun'} />
        </button>

        <div className="user-dropdown">
          <button
            className="user-button"
            onClick={() => setIsUserDropdownOpen(!isUserDropdownOpen)}
            title={user?.username}
            aria-haspopup="menu"
            aria-expanded={isUserDropdownOpen}
          >
            <div className="user-avatar">{initial}</div>
            <div className="user-info-compact">
              <span className="user-name">{user?.username}</span>
              <span className="user-role">{user?.role}</span>
            </div>
          </button>

          {isUserDropdownOpen && (
            <div className="dropdown-menu" role="menu">
              <div className="dropdown-header">
                <div className="dropdown-user-info">
                  <div className="dropdown-avatar">{initial}</div>
                  <div>
                    <div className="dropdown-username">{user?.username}</div>
                    <div className="dropdown-email">{user?.email}</div>
                  </div>
                </div>
              </div>

              <div className="dropdown-divider"></div>

              <button className="dropdown-item" role="menuitem" onClick={() => handleNavigate('/profile')}>
                <NavIcon name="profile" /> Edit Profile
              </button>

              {user?.role === 'admin' && (
                <button className="dropdown-item" role="menuitem" onClick={() => handleNavigate('/admin')}>
                  <NavIcon name="admin" /> Admin Dashboard
                </button>
              )}

              <div className="dropdown-divider"></div>

              <button className="dropdown-item danger" role="menuitem" onClick={handleLogout}>
                <NavIcon name="logout" /> Sign Out
              </button>
            </div>
          )}
        </div>

        {isUserDropdownOpen && (
          <div
            className="dropdown-backdrop"
            onClick={() => setIsUserDropdownOpen(false)}
          ></div>
        )}
      </div>
    </nav>
  )
}
