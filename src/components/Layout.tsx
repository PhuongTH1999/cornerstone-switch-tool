import { findModuleDef } from '../modules/registry'
import ModuleSidebar from './ModuleSidebar'
import Navbar from './Navbar'

/** Page frame. Inside a module that has sections, they sit in a left sidebar next to the page. */
export default function Layout({ moduleId, children }: { moduleId?: string, children: React.ReactNode }) {
  const module = moduleId ? findModuleDef(moduleId) : undefined
  const tabs = module?.tabs ?? []
  return (
    <div className={tabs.length ? 'has-sidebar' : undefined} style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      <Navbar moduleId={moduleId} />
      {tabs.length > 0 ? (
        <div className="app-body">
          <ModuleSidebar moduleId={module!.id} label={`Mục của ${module!.name}`} tabs={tabs} />
          <div className="app-content">{children}</div>
        </div>
      ) : (
        <div style={{ flex: 1 }}>{children}</div>
      )}
    </div>
  )
}
