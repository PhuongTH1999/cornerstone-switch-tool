import { useState } from 'react'
import { Link, Navigate, Outlet } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useHubModules } from '../modules/registry'
import Icon from './Icon'
import Layout from './Layout'
import '../styles/home-hub.scss'

/**
 * Pages of one module. Needs at least "view" on that module; otherwise a no-access page.
 * Use inside ProtectedRoute, so the user is already an active member here.
 */
export default function ModuleRoute({ moduleId }: { moduleId: string }) {
  const module = useHubModules().find(item => item.id === moduleId)
  const { refresh } = useAuth()
  const [checking, setChecking] = useState(false)

  if (!module || module.availability === 'soon') return <Navigate to="/" replace />
  if (module.availability === 'open') return <Layout moduleId={moduleId}><Outlet /></Layout>

  const recheck = async () => {
    setChecking(true)
    try { await refresh() } catch { /* toast shown by the HTTP client */ } finally { setChecking(false) }
  }

  return (
    <Layout>
      <main className="page page-narrow no-access">
        <span className="no-access-icon"><Icon name="lock" size={22} /></span>
        <h1>Bạn chưa có quyền vào {module.name}</h1>
        <p>Nhờ owner hoặc người quản lý mảng {module.name} cấp quyền ở trang Thành viên và quyền. Được cấp xong, bấm "Kiểm tra lại".</p>
        <div className="no-access-actions">
          <button type="button" className="btn btn-primary" onClick={recheck} disabled={checking}>{checking ? 'Đang kiểm tra…' : 'Kiểm tra lại'}</button>
          <Link to="/" className="btn btn-outline">Về trang chủ</Link>
        </div>
      </main>
    </Layout>
  )
}
