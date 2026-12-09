import RequestFeedback from './components/RequestFeedback'
import { Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import LoginPage from './pages/LoginPage'
import IntroductionPage from './pages/IntroductionPage'
import DocsPage from './pages/DocsPage'
import ProfilePage from './pages/ProfilePage'
import AdminPanel from './pages/AdminPanel'
import ToolsPage from './pages/ToolsPage'
import DevToolsPage from './pages/DevToolsPage'
import ProtectedRoute from './components/ProtectedRoute'
import Layout from './components/Layout'

function AppContent() {
  const { isLoading } = useAuth()

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-screen">
        <div className="text-center">
          <div className="spinner mb-4"></div>
          <p>Đang tải…</p>
        </div>
      </div>
    )
  }

  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/" element={<ProtectedRoute><Layout><IntroductionPage /></Layout></ProtectedRoute>} />
      {/* Dashboard đã gộp vào trang chủ; giữ đường dẫn cũ cho link đã lưu */}
      <Route path="/dashboard" element={<Navigate to="/" replace />} />
      <Route path="/docs" element={<ProtectedRoute><Layout><DocsPage /></Layout></ProtectedRoute>} />
      <Route path="/dev-tools" element={<ProtectedRoute><Layout><DevToolsPage /></Layout></ProtectedRoute>} />
      <Route path="/tools" element={<ProtectedRoute><Layout><ToolsPage /></Layout></ProtectedRoute>} />
      <Route path="/profile" element={<ProtectedRoute><Layout><ProfilePage /></Layout></ProtectedRoute>} />
      <Route path="/admin" element={<ProtectedRoute><Layout><AdminPanel /></Layout></ProtectedRoute>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <RequestFeedback />
      <AppContent />
    </AuthProvider>
  )
}
