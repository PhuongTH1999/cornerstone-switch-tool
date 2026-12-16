import RequestFeedback from './components/RequestFeedback'
import { useEffect } from 'react'
import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import LoginPage from './pages/LoginPage'
import HomePage from './pages/HomePage'
import IntroductionPage from './pages/IntroductionPage'
import DocsPage from './pages/DocsPage'
import ProfilePage from './pages/ProfilePage'
import MembersPage from './pages/MembersPage'
import ToolsPage from './pages/ToolsPage'
import DevToolsPage from './pages/DevToolsPage'
import SetupPage from './pages/SetupPage'
import ProtectedRoute from './components/ProtectedRoute'
import ModuleRoute from './components/ModuleRoute'
import Layout from './components/Layout'
import { FeedbackLogProvider } from './context/FeedbackLogContext'
import FeedbackLogPage from './pages/miniapp/FeedbackLogPage'
import LogViewerPage from './pages/miniapp/LogViewerPage'
import CnsLogPage from './pages/miniapp/CnsLogPage'
import DebugPage from './pages/miniapp/DebugPage'
import MiniappHomePage from './pages/miniapp/MiniappHomePage'
import ScanPage from './pages/miniapp/ScanPage'
import AutomationHomePage from './pages/automation/AutomationHomePage'
import RunsPage from './pages/automation/RunsPage'
import RunDetailPage from './pages/automation/RunDetailPage'
import UploadPage from './pages/automation/UploadPage'
import GuidePage from './pages/automation/GuidePage'
import AiPanel from './components/ai/AiPanel'
import { openAiPanel } from './lib/ai/panel'
import { SETUP_SENTENCE } from './lib/ai/aiRules'

/** Old Cornerstone URLs (/docs?doc=…, /tools, /dev-tools) keep working: same page, query and hash under /cornerstone. */
function RedirectKeepQuery({ to }: { to: string }) {
  const { search, hash } = useLocation()
  return <Navigate to={`${to}${search}${hash}`} replace />
}

/** The old Kết nối AI page: the AI now lives in the panel, so open it there (with the setup sentence for ?setup=1). */
function OpenAiPanel() {
  const { search } = useLocation()
  const setup = new URLSearchParams(search).get('setup') === '1'
  useEffect(() => { openAiPanel(setup ? { draft: SETUP_SENTENCE } : {}) }, [setup])
  return <Navigate to="/miniapp" replace />
}

function MovedTo({ base }: { base: string }) {
  const { pathname, search, hash } = useLocation()
  return <Navigate to={`${base}${pathname}${search}${hash}`} replace />
}

function AppContent() {
  const { isLoading, isAuthenticated } = useAuth()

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
    <>
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/" element={<ProtectedRoute><Layout><HomePage /></Layout></ProtectedRoute>} />

      {/* One block per module; ModuleRoute checks the user's level and adds the module tabs. */}
      <Route path="/cornerstone" element={<ProtectedRoute><ModuleRoute moduleId="cornerstone" /></ProtectedRoute>}>
        <Route index element={<IntroductionPage />} />
        <Route path="docs" element={<DocsPage />} />
        <Route path="tools" element={<ToolsPage />} />
        <Route path="dev-tools" element={<DevToolsPage />} />
      </Route>
      <Route path="/miniapp" element={<ProtectedRoute><ModuleRoute moduleId="miniapp" /></ProtectedRoute>}>
        {/* The imported log lives in this provider, shared by the home cards and the three Log feedback tabs; nothing is stored */}
        <Route element={<FeedbackLogProvider />}>
          <Route index element={<MiniappHomePage />} />
          <Route path="feedback" element={<FeedbackLogPage />} />
          <Route path="scan" element={<ScanPage />} />
          <Route path="ai" element={<OpenAiPanel />} />
          <Route path="feedback/log" element={<LogViewerPage />} />
          <Route path="feedback/cornerstone" element={<CnsLogPage />} />
          <Route path="debug" element={<DebugPage />} />
          {/* Links shared before Log feedback had its own section */}
          <Route path="log" element={<RedirectKeepQuery to="/miniapp/feedback/log" />} />
          <Route path="cornerstone" element={<RedirectKeepQuery to="/miniapp/feedback/cornerstone" />} />
        </Route>
      </Route>
      <Route path="/automation" element={<ProtectedRoute><ModuleRoute moduleId="automation" /></ProtectedRoute>}>
        <Route index element={<AutomationHomePage />} />
        <Route path="runs" element={<RunsPage />} />
        <Route path="runs/:id" element={<RunDetailPage />} />
        <Route path="upload" element={<UploadPage />} />
        <Route path="guide" element={<GuidePage />} />
      </Route>
      <Route path="/docs" element={<MovedTo base="/cornerstone" />} />
      <Route path="/tools" element={<MovedTo base="/cornerstone" />} />
      <Route path="/dev-tools" element={<MovedTo base="/cornerstone" />} />
      {/* Dashboard đã gộp vào trang chủ; giữ đường dẫn cũ cho link đã lưu */}
      <Route path="/dashboard" element={<Navigate to="/" replace />} />
      <Route path="/setup" element={<ProtectedRoute><Layout><SetupPage /></Layout></ProtectedRoute>} />
      <Route path="/profile" element={<ProtectedRoute><Layout><ProfilePage /></Layout></ProtectedRoute>} />
      <Route path="/members" element={<ProtectedRoute><Layout><MembersPage /></Layout></ProtectedRoute>} />
      <Route path="/admin" element={<Navigate to="/members" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    {/* One AI panel for every page: it stays mounted, so the chat keeps going while you move around */}
    {isAuthenticated && <AiPanel />}
    </>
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
