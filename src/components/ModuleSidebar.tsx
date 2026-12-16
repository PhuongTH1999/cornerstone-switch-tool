import { useState } from 'react'
import { NavLink } from 'react-router-dom'
import type { ModuleTab } from '../modules/registry'
import Icon from './Icon'
import ModuleEntryLink from './ModuleEntryLink'

// Remembered on this browser, for every module
const COLLAPSED_KEY = 'apphub.sidebarCollapsed'

/** The module's sections, as a left sidebar. It folds to icons to give wide pages (flows, logs, docs) more room. */
export default function ModuleSidebar({ moduleId, label, tabs }: { moduleId: string, label: string, tabs: ModuleTab[] }) {
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(COLLAPSED_KEY) === '1' } catch { return false }
  })
  const toggle = () => {
    const next = !collapsed
    setCollapsed(next)
    try { localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0') } catch { /* private mode: not remembered */ }
  }

  return (
    <nav className={`module-sidebar${collapsed ? ' is-collapsed' : ''}`} aria-label={label}>
      {tabs.map(tab => tab.opensModule ? (
        <ModuleEntryLink key={tab.to} tab={tab} from={moduleId} className="module-sidebar-item" labelClassName="module-sidebar-label" showIcon />
      ) : (
        <NavLink
          key={tab.to}
          to={tab.to}
          end={tab.end}
          title={collapsed ? tab.label : undefined}
          className={({ isActive }) => `module-sidebar-item${isActive ? ' active' : ''}`}
        >
          <Icon name={tab.icon} className="navbar-icon" />
          <span className="module-sidebar-label">{tab.label}</span>
        </NavLink>
      ))}
      <button
        type="button"
        className="module-sidebar-item module-sidebar-toggle"
        onClick={toggle}
        aria-expanded={!collapsed}
        aria-label={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
        title={collapsed ? 'Mở rộng' : undefined}
      >
        <Icon name="chevron" className="navbar-icon module-sidebar-chevron" />
        <span className="module-sidebar-label">Thu gọn</span>
      </button>
    </nav>
  )
}
