import { useEffect, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Icon, { type IconName } from '../../components/Icon'
import { useFilePicker } from '../../components/miniapp/LogImport'
import { useFeedbackLog } from '../../context/FeedbackLogContext'
import { debugApi, type DebugSession } from '../../lib/miniappDebug/api'
import '../../styles/miniapp.scss'

/** Miniapp home: one card per tool. Clicking a card opens that tool; its buttons start it right away. */
export default function MiniappHomePage() {
  const navigate = useNavigate()
  const { log, load, loading, error } = useFeedbackLog()
  const picker = useFilePicker(() => navigate('/miniapp/feedback'))
  const [sessions, setSessions] = useState<DebugSession[] | null>(null)
  const [over, setOver] = useState(false)

  useEffect(() => {
    let cancelled = false
    debugApi.list().then(list => { if (!cancelled) setSessions(list) }, () => { if (!cancelled) setSessions([]) })
    return () => { cancelled = true }
  }, [])

  const onDrop = async (event: DragEvent) => {
    event.preventDefault()
    setOver(false)
    const file = event.dataTransfer.files?.[0]
    if (!file) return
    await load(file)
    navigate('/miniapp/feedback')
  }

  const latest = sessions?.[0]
  return (
    <main className="page mh-page">
      {picker.element}
      <header className="page-header">
        <h1 className="page-title">Miniapp</h1>
        <p className="page-lead">Hai công cụ cho mini app. Bấm vào thẻ để mở công cụ đó.</p>
      </header>

      <div className="mh-cards">
        <ToolCard
          to="/miniapp/debug"
          icon="bolt"
          title="Debug log trực tiếp"
          text="Dán đoạn code vào bản dev của mini app. Điều hướng, API, bridge, log và lỗi hiện ngay khi app chạy trên máy test."
          actions={<>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/miniapp/debug?start=new')}>Tạo phiên mới</button>
            <button type="button" className="btn btn-outline" onClick={() => navigate('/miniapp/debug?start=sample')}>Xem dữ liệu mẫu</button>
          </>}
          foot={sessions === null ? 'Đang tải phiên…'
            : latest ? <>
              <span className="mh-live"><span className="mh-live-dot" />{sessions.length} phiên đang mở</span>
              <Link to={`/miniapp/debug?session=${encodeURIComponent(latest.code)}`}>Mở lại <code>{latest.code}</code></Link>
              <span className="fl-muted">{latest.client?.appName || latest.client?.appId || 'chưa có thiết bị'} · {latest.event_count.toLocaleString('vi-VN')} sự kiện</span>
            </>
            : 'Chưa có phiên nào đang mở. Phiên tự hết hạn sau 4 giờ.'}
        />

        <ToolCard
          to="/miniapp/feedback"
          icon="docs"
          title="Phân tích log feedback"
          text="Mở file .yml người dùng gửi kèm feedback: họ viết gì, đi qua màn hình nào, lỗi gì, mini app nào và Cornerstone. Có thể kéo file thả vào thẻ này."
          className={over ? 'is-over' : ''}
          dropProps={{
            onDragOver: (event: DragEvent) => { event.preventDefault(); setOver(true) },
            onDragLeave: () => setOver(false),
            onDrop: (event: DragEvent) => { void onDrop(event) },
          }}
          actions={<>
            <button type="button" className="btn btn-primary" onClick={picker.open} disabled={loading}>{loading ? 'Đang đọc file…' : 'Chọn file log'}</button>
            {log && <button type="button" className="btn btn-outline" onClick={() => navigate('/miniapp/feedback')}>Tiếp tục xem file đang mở</button>}
          </>}
          foot={<>
            {error ? <span className="is-danger" role="alert">{error}</span>
              : log ? <span>Đang mở: <code title={log.fileName}>{log.fileName}</code> · {log.parsed.entries.length.toLocaleString('vi-VN')} dòng</span>
                : <span>File chỉ được đọc trên trình duyệt này, không gửi lên server và không lưu lại.</span>}
          </>}
        />
      </div>
    </main>
  )
}

interface ToolCardProps {
  to: string
  icon: IconName
  title: string
  text: string
  actions: ReactNode
  foot: ReactNode
  className?: string
  dropProps?: {
    onDragOver: (event: DragEvent) => void
    onDragLeave: () => void
    onDrop: (event: DragEvent) => void
  }
}

/** The whole card opens the tool; a click on one of its own buttons or links does that button's job instead. */
function ToolCard({ to, icon, title, text, actions, foot, className = '', dropProps }: ToolCardProps) {
  const navigate = useNavigate()
  const onClick = (event: MouseEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest('a, button, input, label')) return
    navigate(to)
  }
  return (
    <section className={`panel mh-card ${className}`} onClick={onClick} {...dropProps}>
      <span className="mh-card-icon"><Icon name={icon} size={22} /></span>
      <h2 className="mh-card-title"><Link to={to}>{title}<span aria-hidden="true"> →</span></Link></h2>
      <p className="mh-card-text">{text}</p>
      <div className="mh-card-actions">{actions}</div>
      <div className="mh-card-foot">{foot}</div>
    </section>
  )
}
