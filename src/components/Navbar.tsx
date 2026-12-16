import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { displayName, useAuth } from '../context/AuthContext'
import { LEVEL_LABEL, ROLE_LABEL } from '../lib/hubApi'
import { STATUS_LABEL, useHubModules, type HubModuleView } from '../modules/registry'
import '../styles/navbar.scss'
import Icon, { type IconName } from './Icon'
import { toggleAiPanel, useAiPanel } from '../lib/ai/panel'
import { SETUP_PATH, canSetUp } from '../lib/helper/setup'
import { LaptopIcon } from './setup/SetupIcons'

// Same key and default as the pre-paint script in index.html.
const THEME_KEY = 'cornerstone-theme'

function NavIcon({ name }: { name: IconName }) {
  return <Icon name={name} className="navbar-icon" />
}

function moduleHint(module: HubModuleView) {
  if (module.availability === 'soon') return STATUS_LABEL.planned
  if (module.availability === 'locked') return 'Chưa có quyền'
  if (module.preview) return 'Xem trước'
  return LEVEL_LABEL[module.level]
}

/** "Domains" menu: jump to any module the user can open; others are listed but disabled. */
function ModuleSwitcher({ currentId }: { currentId?: string }) {
  const modules = useHubModules()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const location = useLocation()
  const current = modules.find(module => module.id === currentId)

  useEffect(() => setOpen(false), [location.pathname])
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    const onClick = (event: MouseEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onClick)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onClick)
    }
  }, [open])

  return (
    <div className="module-switcher" ref={rootRef}>
      <button
        type="button"
        className={`module-switcher-button${current ? ' is-current' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
      >
        {current && <span className="module-switcher-icon"><Icon name={current.icon} size={14} /></span>}
        <span className="navbar-label">{current ? current.name : 'Domains'}</span>
        <Icon name="chevron" size={14} className="module-switcher-chevron" />
      </button>

      {open && (
        <div className="module-menu" role="menu" aria-label="Chuyển domain">
          <p className="module-menu-title">Chuyển domain</p>
          {modules.map(module => {
            const isCurrent = module.id === currentId
            const body = (
              <>
                <span className={`module-menu-icon${module.availability === 'open' ? ' is-open' : ''}`}><Icon name={module.icon} size={16} /></span>
                <span className="module-menu-name">{module.name}</span>
                <span className="module-menu-hint">
                  {module.availability === 'locked' && <Icon name="lock" size={12} />}
                  {isCurrent ? 'Đang ở đây' : moduleHint(module)}
                </span>
              </>
            )
            return module.availability === 'open'
              ? <Link key={module.id} to={module.basePath!} role="menuitem" className={`module-menu-item${isCurrent ? ' is-current' : ''}`}>{body}</Link>
              : <span key={module.id} role="menuitem" aria-disabled="true" className="module-menu-item is-disabled">{body}</span>
          })}
          <div className="dropdown-divider" />
          <Link to="/" role="menuitem" className="module-menu-all">Xem tất cả domain</Link>
        </div>
      )}
    </div>
  )
}

/** Trợ lý AI: opens the panel on the right. A dot when an AI is connected; a glow and "!" when Webadmin still needs setting up. */
function AiButton() {
  const { open, connected, setupShown, ...panel } = useAiPanel()
  const needsSetup = panel.needsSetup && !setupShown
  const label = needsSetup ? 'Trợ lý AI: Webadmin chưa tích hợp, AI có thể làm giúp' : 'Trợ lý AI'
  return (
    <button type="button" className={`navbar-ai-btn${open ? ' is-on' : ''}${needsSetup && !open ? ' is-need' : ''}`}
      onClick={toggleAiPanel} aria-expanded={open} aria-controls="ai-panel" aria-label={label} title={`${label} (⌘J)`}>
      <Icon name="sparkle" size={16} /><span>AI</span>
      {needsSetup && !open ? <span className="navbar-ai-bang" aria-hidden="true">!</span> : connected && <span className="navbar-ai-dot" aria-hidden="true" />}
    </button>
  )
}

export default function Navbar({ moduleId }: { moduleId?: string }) {
  const { user, logout, canManageMembers } = useAuth()
  const navigate = useNavigate()
  const [isUserDropdownOpen, setIsUserDropdownOpen] = useState(false)
  const [theme, setTheme] = useState(() => document.documentElement.getAttribute('data-theme') || 'dark')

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

  const name = displayName(user)
  const initial = name.charAt(0).toUpperCase()
  const roleLabel = user ? ROLE_LABEL[user.hub_role] : ''
  const avatar = (className: string) => user?.picture
    ? <img className={className} src={user.picture} alt="" referrerPolicy="no-referrer" />
    : <div className={className}>{initial}</div>
  const navClass = ({ isActive }: { isActive: boolean }) => `navbar-item${isActive ? ' active' : ''}`

  return (
    <header className="app-header">
    <nav className="navbar" aria-label="Điều hướng chính">
      {/* Left: hub brand, then either Home + module menu, or the current module */}
      <div className="navbar-left">
        <Link to="/" className="navbar-brand-link" aria-label="App Hub, về trang chủ">
          <div className="navbar-brand">
            <span className="navbar-logo-mark"><Icon name="apps" size={18} /></span>
            <span className="navbar-title">App Hub</span>
          </div>
        </Link>

        {moduleId
          ? <><span className="navbar-sep" aria-hidden="true">/</span><ModuleSwitcher currentId={moduleId} /></>
          : <>
              <NavLink to="/" end className={navClass}><NavIcon name="home" /><span className="navbar-label">Trang chủ</span></NavLink>
              <ModuleSwitcher />
            </>}
      </div>

      {/* Center: Spacer */}
      <div className="navbar-center"></div>

      {/* Right: AI + Theme + User */}
      <div className="navbar-right">
        <AiButton />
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
            title={name}
            aria-haspopup="menu"
            aria-expanded={isUserDropdownOpen}
          >
            {avatar('user-avatar')}
            <div className="user-info-compact">
              <span className="user-name">{name}</span>
              <span className="user-role">{roleLabel}</span>
            </div>
          </button>

          {isUserDropdownOpen && (
            <div className="dropdown-menu" role="menu">
              <div className="dropdown-header">
                <div className="dropdown-user-info">
                  {avatar('dropdown-avatar')}
                  <div>
                    <div className="dropdown-username">{name}</div>
                    <div className="dropdown-email">{user?.email}</div>
                  </div>
                </div>
              </div>

              <div className="dropdown-divider"></div>

              <button className="dropdown-item" role="menuitem" onClick={() => handleNavigate('/profile')}>
                <NavIcon name="profile" /> Tài khoản và quyền
              </button>

              {canManageMembers && (
                <button className="dropdown-item" role="menuitem" onClick={() => handleNavigate('/members')}>
                  <NavIcon name="members" /> Thành viên & quyền
                </button>
              )}

              {canSetUp() && (
                <button className="dropdown-item" role="menuitem" onClick={() => handleNavigate(SETUP_PATH)}>
                  <LaptopIcon /> Dev setup
                </button>
              )}

              <div className="dropdown-divider"></div>

              <button className="dropdown-item danger" role="menuitem" onClick={handleLogout}>
                <NavIcon name="logout" /> Đăng xuất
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

    </header>
  )
}
