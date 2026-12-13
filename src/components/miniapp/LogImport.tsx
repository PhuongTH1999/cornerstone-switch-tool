import { useRef, useState, type DragEvent } from 'react'
import { Navigate, NavLink, useNavigate } from 'react-router-dom'
import { useFeedbackLog } from '../../context/FeedbackLogContext'
import Icon from '../Icon'
import { MASK } from '../../lib/feedbackLog/mask'

const ACCEPT = '.yml,.yaml,.log,.txt,text/plain'

/**
 * TẠM TẮT (13/12): nạp file log .yml bằng tay. Log feedback chỉ lấy từ Webadmin.
 * Code nạp file vẫn giữ nguyên; bật lại bằng cách đổi thành true.
 */
export const FILE_IMPORT = false

/** The list of feedback, where every log opens from and returns to */
export const FEEDBACK_LIST_PATH = '/miniapp/feedback'

/** What a log tab shows with no log open: the file drop area, or (file import off) the feedback list. */
export function NoLog() {
  return FILE_IMPORT ? <LogDropzone /> : <Navigate to={FEEDBACK_LIST_PATH} replace />
}

export function useFilePicker(onLoaded?: () => void) {
  const { load } = useFeedbackLog()
  const input = useRef<HTMLInputElement>(null)
  const open = () => input.current?.click()
  const element = (
    <input
      ref={input}
      type="file"
      accept={ACCEPT}
      hidden
      onChange={event => {
        const file = event.target.files?.[0]
        if (file) void load(file).then(() => onLoaded?.())
        event.target.value = ''
      }}
    />
  )
  return { open, element }
}

/** Big drop area shown while no log is loaded. */
export function LogDropzone({ compact = false }: { compact?: boolean }) {
  const { load, loading, error } = useFeedbackLog()
  const picker = useFilePicker()
  const [over, setOver] = useState(false)

  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setOver(false)
    const file = event.dataTransfer.files?.[0]
    if (file) void load(file)
  }

  return (
    <div className={`fl-drop${over ? ' is-over' : ''}${compact ? ' is-compact' : ''}`}
      onDragOver={event => { event.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
    >
      {picker.element}
      <span className="fl-drop-icon"><Icon name="docs" size={22} /></span>
      <div className="fl-drop-text">
        <h2>{loading ? 'Đang đọc file…' : 'Kéo file log feedback vào đây'}</h2>
        <p>File <code>&lt;id&gt;_&lt;thời gian&gt;_log.yml</code> tải từ tool feedback. File được đọc ngay trên trình duyệt, không gửi lên server và không lưu lại; tải lại trang là mất.</p>
        <p>Token, mã OTP, số điện thoại, session và chữ ký được che thành <span className="fl-mask">{MASK}</span> trước khi hiện.</p>
      </div>
      <button type="button" className="btn btn-primary" onClick={picker.open} disabled={loading}>Chọn file</button>
      {error && <p className="notice notice-danger fl-drop-error" role="alert">{error}</p>}
    </div>
  )
}

const sizeText = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)

/** File name, size and actions, at the top of every tab once a log is loaded. */
export function LogFileBar() {
  const { log, clear, loading, error } = useFeedbackLog()
  const picker = useFilePicker()
  const navigate = useNavigate()
  if (!log) return null
  // From any tab (Tổng quan, Xem log, Cornerstone) closing goes back to the list, not to an empty tab
  const close = () => { clear(); navigate(FEEDBACK_LIST_PATH) }
  return (
    <div className="fl-filebar">
      {picker.element}
      {/* A log opened from the Webadmin list leads with a clear way back to that list */}
      {log.origin && (
        <button type="button" className="btn btn-outline btn-sm fl-filebar-back" onClick={close}>
          <Icon name="arrow" size={16} />Danh sách feedback
        </button>
      )}
      <Icon name="docs" size={16} />
      <span className="fl-filebar-name" title={log.fileName}>{log.fileName}</span>
      <span className="fl-filebar-meta">{log.origin && <>{log.origin} · </>}{sizeText(log.fileSize)} · {log.parsed.entries.length.toLocaleString('vi-VN')} dòng · {log.overview.startClock.slice(0, 8)} – {log.overview.endClock.slice(0, 8)}</span>
      {!log.origin && (
        <span className="fl-filebar-actions">
          {FILE_IMPORT && <button type="button" className="btn btn-outline btn-sm" onClick={picker.open} disabled={loading}>{loading ? 'Đang đọc…' : 'Đổi file'}</button>}
          <button type="button" className="btn btn-ghost btn-sm" onClick={close}>Đóng file</button>
        </span>
      )}
      {error && <p className="notice notice-danger" role="alert">{error}</p>}
      <FeedbackTabs />
    </div>
  )
}

const FEEDBACK_TABS = [
  { to: '/miniapp/feedback', label: 'Tổng quan', hint: 'Góp ý, hành trình, vấn đề', icon: 'docs', end: true },
  { to: '/miniapp/feedback/log', label: 'Xem log', hint: 'Luồng theo mini app, từng dòng log', icon: 'json', end: false },
  { to: '/miniapp/feedback/cornerstone', label: 'Cornerstone', hint: 'Request, refID, block', icon: 'layers', end: false },
] as const

/** The three ways to read the open file, as big tabs with what each holds. Shown only once a file is open. */
function FeedbackTabs() {
  const { log } = useFeedbackLog()
  const count = (to: string) => !log ? ''
    : to === '/miniapp/feedback' ? `${log.overview.issues.length} vấn đề`
    : to === '/miniapp/feedback/log' ? `${log.parsed.entries.length.toLocaleString('vi-VN')} dòng`
    : `${log.cns.requestCount} request`
  return (
    <nav className="fl-subtabs" aria-label="Xem file log theo">
      {FEEDBACK_TABS.map(t => (
        <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => `fl-subtab${isActive ? ' active' : ''}`}>
          <Icon name={t.icon} size={18} />
          <span className="fl-subtab-text">
            <span className="fl-subtab-label">{t.label}<span className="fl-subtab-count">{count(t.to)}</span></span>
            <span className="fl-subtab-hint">{t.hint}</span>
          </span>
        </NavLink>
      ))}
    </nav>
  )
}

/** Text with every masked value highlighted. */
export function MaskedText({ text }: { text: string }) {
  if (!text.includes(MASK)) return <>{text}</>
  const parts = text.split(MASK)
  return <>{parts.map((part, i) => <span key={i}>{part}{i < parts.length - 1 && <span className="fl-mask">{MASK}</span>}</span>)}</>
}
