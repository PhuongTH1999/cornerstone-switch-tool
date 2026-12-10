import Navbar from './Navbar'

/** Page frame. With a moduleId the header gets the module's tabs as a second row. */
export default function Layout({ moduleId, children }: { moduleId?: string, children: React.ReactNode }) {
  return (
    <div className={moduleId ? 'has-subnav' : undefined} style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      <Navbar moduleId={moduleId} />
      <div style={{ flex: 1 }}>
        {children}
      </div>
    </div>
  )
}
