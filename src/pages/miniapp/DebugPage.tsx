import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import JsonTree from '../../components/miniapp/JsonTree'
import { MaskedText } from '../../components/miniapp/LogImport'
import { copyText } from '../../lib/clipboard'
import { maskDeep } from '../../lib/feedbackLog/mask'
import { DebugApiError, debugApi, ingestUrl, type DebugEvent, type DebugEventType, type DebugSession } from '../../lib/miniappDebug/api'
import { clientSource } from '../../lib/miniappDebug/clientSource'
import { SAMPLE_EVENTS, SAMPLE_SESSION } from '../../lib/miniappDebug/sample'
import { TYPES, TYPE_LABEL, isFailure, ms, readSessionFile, resultText } from '../../lib/miniappDebug/events'
import '../../styles/miniapp.scss'

type Mode = 'none' | 'live' | 'sample' | 'file'

const SESSION_KEY = 'miniapp_debug_session'
/** How long a row that just arrived keeps its slide-in look. */
const FRESH_MS = 1500
const clock = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : `${d.toLocaleTimeString('vi-VN', { hour12: false })}.${String(d.getMilliseconds()).padStart(3, '0')}`
}
export default function DebugPage() {
  const [mode, setMode] = useState<Mode>('none')
  const [session, setSession] = useState<DebugSession | null>(null)
  const [events, setEvents] = useState<DebugEvent[]>([])
  const [paused, setPaused] = useState(false)
  const [ended, setEnded] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [openSessions, setOpenSessions] = useState<DebugSession[] | null>(null)
  const [serverNote, setServerNote] = useState('')
  const [lastPoll, setLastPoll] = useState<number>(0)
  const lastId = useRef(0)
  /** id → when it arrived, for events that came in while the page was open (not the backlog of the first load) */
  const arrived = useRef(new Map<number, number>())
  const loadedOnce = useRef(false)
  const [cleared, setCleared] = useState<{ count: number, at: number } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const showLive = useCallback((next: DebugSession) => {
    lastId.current = 0
    loadedOnce.current = false
    arrived.current.clear()
    setCleared(null)
    setEvents([]); setSession(next); setMode('live'); setEnded(false); setPaused(false); setError('')
    try { sessionStorage.setItem(SESSION_KEY, next.code) } catch { /* private mode */ }
  }, [])

  // Started from a Miniapp home card: ?start=new creates a session, ?start=sample shows sample data, ?session=CODE reopens one
  const [params, setParams] = useSearchParams()
  const intent = useRef({ start: params.get('start'), session: params.get('session') })
  useEffect(() => {
    if (params.has('start') || params.has('session')) setParams({}, { replace: true })
  }, [params, setParams])

  // Resume the session of this tab, or list open ones
  useEffect(() => {
    let cancelled = false
    const { start: wanted, session: wantedCode } = intent.current
    intent.current = { start: null, session: null }
    if (wanted === 'sample') { setSession(SAMPLE_SESSION); setEvents(SAMPLE_EVENTS); setMode('sample') }
    if (wanted === 'new') {
      setBusy(true)
      // Not tied to this effect run: in dev, StrictMode runs it twice and the second run no longer sees the intent
      debugApi.create().then(showLive, (e: Error) => setError(e.message)).finally(() => setBusy(false))
    }
    debugApi.list().then(list => {
      if (cancelled) return
      setOpenSessions(list)
      if (wanted) return
      let saved = wantedCode ?? ''
      if (!saved) try { saved = sessionStorage.getItem(SESSION_KEY) ?? '' } catch { /* ignore */ }
      const resume = list.find(s => s.code === saved)
      if (resume) showLive(resume)
    }).catch((e: DebugApiError) => { if (!cancelled) { setOpenSessions([]); setServerNote(e.message) } })
    return () => { cancelled = true }
  }, [showLive])

  // Poll for new events: every 3 s while events come in, every 10 s after a quiet minute, never while the tab is hidden
  const code = mode === 'live' ? session?.code : undefined
  useEffect(() => {
    if (!code || paused || ended) return
    let cancelled = false
    let timer: number | undefined
    let quietSince = Date.now()
    const tick = async () => {
      if (cancelled) return
      if (document.hidden) { timer = window.setTimeout(tick, 3000); return }
      try {
        const res = await debugApi.events(code, lastId.current)
        if (cancelled) return
        setSession(res.session)
        setLastPoll(Date.now())
        setError('')
        if (res.events.length) {
          lastId.current = res.events[res.events.length - 1].id
          if (loadedOnce.current) { const now = Date.now(); for (const e of res.events) arrived.current.set(e.id, now) }
          setEvents(prev => [...prev, ...res.events])
          quietSince = Date.now()
        }
        if (!res.more) loadedOnce.current = true
        timer = window.setTimeout(tick, res.more ? 300 : Date.now() - quietSince > 60_000 ? 10_000 : 3000)
      } catch (e) {
        if (cancelled) return
        const err = e as DebugApiError
        if (err.status === 404) { setEnded(true); setError('Phiên đã kết thúc hoặc hết hạn. Log đã nhận vẫn còn ở đây cho tới khi bạn rời trang.'); return }
        setError(err.message)
        timer = window.setTimeout(tick, 10_000)
      }
    }
    void tick()
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [code, paused, ended])

  const start = async () => {
    setBusy(true); setError('')
    try { showLive(await debugApi.create()) } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const endSession = async () => {
    if (!session || mode !== 'live') return
    if (!window.confirm(`Kết thúc phiên ${session.code}? Mini app sẽ ngừng gửi và log trên máy chủ bị xóa.`)) return
    try { await debugApi.end(session.code) } catch { /* already gone */ }
    try { sessionStorage.removeItem(SESSION_KEY) } catch { /* ignore */ }
    setEnded(true)
  }
  const close = () => {
    setMode('none'); setSession(null); setEvents([]); setEnded(false); setError('')
    try { sessionStorage.removeItem(SESSION_KEY) } catch { /* ignore */ }
    debugApi.list().then(setOpenSessions).catch(() => undefined)
  }
  const openFile = async (file: File) => {
    try {
      const { session: s, events: list } = readSessionFile(await file.text())
      setSession(s); setEvents(list); setMode('file'); setEnded(false); setError('')
    } catch (e) { setError((e as Error).message) }
  }
  // Clears the screen only: the device keeps sending and new events show up as usual
  const clearLog = () => {
    setCleared({ count: events.length, at: Date.now() })
    setEvents([])
    arrived.current.clear()
  }
  const isFresh = useCallback((id: number) => Date.now() - (arrived.current.get(id) ?? 0) < FRESH_MS, [])
  const exportSession = () => {
    if (!session) return
    const blob = new Blob([JSON.stringify({ session, events }, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `debug_${session.code}_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <main className="page fl-page dbg-page">
      <header className="page-header dbg-header">
        <div>
          <h1 className="page-title">Debug log</h1>
          <p className="page-lead">Sự kiện từ mini app đang chạy trên máy test hiện ở đây gần như theo thời gian thực: điều hướng, bridge, API, Cornerstone, tracking, log và lỗi. Bấm một dòng để xem JSON.</p>
        </div>
        {mode !== 'none' && session && (
          <div className="dbg-actions">
            <LiveBadge mode={mode} paused={paused} ended={ended} lastPoll={lastPoll} />
            {mode === 'live' && !ended && <button type="button" className="btn btn-outline btn-sm" onClick={() => setPaused(!paused)}>{paused ? 'Tiếp tục' : 'Tạm dừng'}</button>}
            <button type="button" className="btn btn-outline btn-sm" onClick={exportSession} disabled={!events.length}>Xuất phiên (.json)</button>
            {mode === 'live' && !ended && <button type="button" className="btn btn-ghost btn-sm" onClick={endSession}>Kết thúc phiên</button>}
            {(mode !== 'live' || ended) && <button type="button" className="btn btn-ghost btn-sm" onClick={close}>Đóng</button>}
          </div>
        )}
      </header>

      <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void openFile(f); e.target.value = '' }} />
      {error && <p className={`notice ${ended ? '' : 'notice-danger'} dbg-error`} role="alert">{error}</p>}

      {mode === 'none' || !session ? (
        <>
        {serverNote && !error && <p className="notice dbg-error">Chưa kết nối được dịch vụ debug: {serverNote} Bạn vẫn mở được file phiên hoặc xem dữ liệu mẫu.</p>}
        <StartPanel busy={busy} onStart={start} onFile={() => fileInput.current?.click()} onSample={() => { setSession(SAMPLE_SESSION); setEvents(SAMPLE_EVENTS); setMode('sample'); setError('') }} openSessions={openSessions} onResume={showLive} />
        </>
      ) : (
        <>
          {mode === 'sample' && <p className="notice dbg-error">Dữ liệu mẫu để xem giao diện, không phải từ thiết bị thật.</p>}
          <SessionStrip session={session} mode={mode} />
          {mode === 'live' && !ended && <ConnectGuide code={session.code} defaultOpen={events.length === 0} />}
          <EventsView events={events} waiting={mode === 'live' && !ended} cleared={cleared} onClear={clearLog} isFresh={isFresh} />
        </>
      )}
    </main>
  )
}

function LiveBadge({ mode, paused, ended, lastPoll }: { mode: Mode, paused: boolean, ended: boolean, lastPoll: number }) {
  const text = mode === 'sample' ? 'Dữ liệu mẫu' : mode === 'file' ? 'Từ file' : ended ? 'Đã kết thúc' : paused ? 'Tạm dừng' : lastPoll ? 'Đang nhận' : 'Đang kết nối…'
  return <span className={`dbg-live${mode === 'live' && !paused && !ended ? ' is-on' : ''}`}><span className="dbg-live-dot" />{text}</span>
}

function StartPanel({ busy, onStart, onFile, onSample, openSessions, onResume }: {
  busy: boolean, onStart: () => void, onFile: () => void, onSample: () => void, openSessions: DebugSession[] | null, onResume: (s: DebugSession) => void
}) {
  return (
    <div className="fl-stack">
      <section className="panel dbg-start">
        <div>
          <h2 className="fl-h2">Bắt đầu phiên debug</h2>
          <p>Tạo phiên để có mã ghép nối. Dán đoạn code App Hub đưa ra vào bản dev của mini app; khi app chạy, sự kiện sẽ hiện ở đây. Phiên tự hết hạn sau 4 giờ.</p>
        </div>
        <div className="dbg-start-actions">
          <button type="button" className="btn btn-primary" onClick={onStart} disabled={busy}>{busy ? 'Đang tạo…' : 'Tạo phiên mới'}</button>
          <button type="button" className="btn btn-outline" onClick={onFile}>Mở file phiên (.json)</button>
          <button type="button" className="btn btn-ghost" onClick={onSample}>Xem dữ liệu mẫu</button>
        </div>
      </section>
      {openSessions && openSessions.length > 0 && (
        <section className="panel" aria-labelledby="open-h">
          <h2 id="open-h" className="fl-h2">Phiên đang mở của bạn</h2>
          <ul className="dbg-open">
            {openSessions.map(s => (
              <li key={s.code}>
                <code>{s.code}</code>
                <span>{s.client?.appName || s.client?.appId || 'Chưa có thiết bị kết nối'}</span>
                <span className="fl-muted">{s.event_count} sự kiện · hết hạn {new Date(s.expires_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</span>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => onResume(s)}>Mở lại</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function SessionStrip({ session, mode }: { session: DebugSession, mode: Mode }) {
  const c = session.client ?? {}
  const device = [c.device, c.platform && `${String(c.platform).charAt(0).toUpperCase()}${String(c.platform).slice(1)}${c.osVersion ? ' ' + c.osVersion : ''}`, c.momoVersion && `MoMo ${c.momoVersion}`].filter(Boolean).join(' · ')
  return (
    <section className="panel fl-device" aria-label="Thiết bị đang kết nối">
      <div className="fl-device-facts">
        <div><span>Thiết bị</span><strong>{device || 'Chưa có'}</strong></div>
        <div><span>Mini app</span><strong>{c.appName || c.appId || 'Chưa có'} {c.appVersion ? <code>{c.appVersion}</code> : null}</strong></div>
        <div><span>Môi trường</span><strong>{c.env ? String(c.env).toUpperCase() : '—'}</strong></div>
        <div><span>Phiên</span><strong>{mode === 'live' ? session.code : session.label || session.code} · từ {clock(session.created_at).slice(0, 8)}</strong></div>
      </div>
      {mode === 'live' && (
        <div className="fl-device-stats">
          <div><strong>{session.event_count}</strong><span>sự kiện máy chủ đã nhận</span></div>
          <div><strong className="dbg-code">{session.code}</strong><span>mã ghép nối</span></div>
        </div>
      )}
    </section>
  )
}

function ConnectGuide({ code, defaultOpen }: { code: string, defaultOpen: boolean }) {
  const [appId, setAppId] = useState('')
  const [copied, setCopied] = useState(false)
  const source = useMemo(() => clientSource({ ingestUrl: ingestUrl(code), appId: appId.trim(), env: 'dev' }), [code, appId])
  return (
    <details className="panel dbg-guide" open={defaultOpen}>
      <summary><strong>Cách kết nối mini app</strong> <span className="fl-muted">Dán đoạn code vào bản dev, mở app, sự kiện sẽ hiện ở dưới</span></summary>
      <ol className="dbg-steps">
        <li>Nhập appId (không bắt buộc): <input className="dbg-input" value={appId} onChange={e => setAppId(e.target.value)} placeholder="vn.momo.billelectric" aria-label="appId" /></li>
        <li>Copy đoạn code dưới đây, dán vào đầu file entry của mini app (ví dụ <code>index.js</code>), chỉ trong bản dev.</li>
        <li>Đoạn code tự gửi API (<code>fetch</code>), <code>console.*</code> và lỗi chưa bắt. Thêm sự kiện khác bằng <code>HubDebug.nav(from, to, params)</code>, <code>HubDebug.bridge(method, args, result, ms)</code>, <code>HubDebug.render(name, data, ms)</code>, <code>HubDebug.track(event, props)</code>.</li>
        <li>Token, OTP, số điện thoại và các trường bí mật được che trước khi gửi. Mã ghép nối là chìa khóa của phiên: đừng chia sẻ công khai.</li>
      </ol>
      <div className="dbg-snippet">
        <button type="button" className="btn btn-primary btn-sm" onClick={async () => { await copyText(source); setCopied(true); window.setTimeout(() => setCopied(false), 1500) }}>{copied ? 'Đã copy' : 'Copy code'}</button>
        <pre>{source}</pre>
      </div>
    </details>
  )
}

function EventsView({ events, waiting, cleared, onClear, isFresh }: {
  events: DebugEvent[], waiting: boolean, cleared: { count: number, at: number } | null, onClear: () => void, isFresh: (id: number) => boolean
}) {
  const [query, setQuery] = useState('')
  const [type, setType] = useState<DebugEventType | 'all' | 'fail'>('all')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [view, setView] = useState<'tree' | 'text'>('tree')
  const [openDepth, setOpenDepth] = useState(3)
  const [treeKey, setTreeKey] = useState(0)
  const [copied, setCopied] = useState(false)

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: events.length, fail: events.filter(isFailure).length }
    for (const e of events) c[e.type] = (c[e.type] ?? 0) + 1
    return c
  }, [events])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return events.filter(e => (type === 'all' || (type === 'fail' ? isFailure(e) : e.type === type))
      && (!q || e.name.toLowerCase().includes(q) || (e.status ?? '').toLowerCase().includes(q) || JSON.stringify(e.data ?? '').toLowerCase().includes(q)))
  }, [events, query, type])

  // Time axis for the small bars under each row
  const t0 = events.length ? Date.parse(events[0].at) : 0
  const tEnd = events.reduce((max, e) => Math.max(max, Date.parse(e.at) + (e.duration_ms ?? 0)), t0 + 1)
  const span = Math.max(1, tEnd - t0)

  // Newest first
  const rows = useMemo(() => [...filtered].reverse(), [filtered])
  const selected = filtered.find(e => e.id === selectedId) ?? rows[0]

  // New rows go on top: if the reader has scrolled down, keep what they are reading where it is
  const rowsRef = useRef<HTMLDivElement>(null)
  const lastHeight = useRef(0)
  useLayoutEffect(() => {
    const el = rowsRef.current
    if (!el) return
    const grew = el.scrollHeight - lastHeight.current
    if (lastHeight.current && grew > 0 && el.scrollTop > 8) el.scrollTop += grew
    lastHeight.current = el.scrollHeight
  }, [rows])
  const masked = useMemo(() => (selected ? maskDeep(selected.data) : null), [selected])
  const text = useMemo(() => JSON.stringify(masked, null, 2) ?? '', [masked])

  if (!events.length) {
    const at = cleared ? new Date(cleared.at).toLocaleTimeString('vi-VN', { hour12: false }) : ''
    return (
      <p className="panel fl-empty dbg-waiting">
        {cleared ? `Đã xóa ${cleared.count.toLocaleString('vi-VN')} log lúc ${at}. ` : ''}
        {waiting ? (cleared ? 'Log mới sẽ hiện ở đây.' : 'Đang chờ sự kiện đầu tiên từ mini app…') : 'Chưa có sự kiện nào.'}
      </p>
    )
  }

  const chips: Array<{ id: DebugEventType | 'all' | 'fail', label: string }> = [
    { id: 'all', label: 'Tất cả' }, { id: 'fail', label: 'Lỗi & thất bại' },
    ...TYPES.filter(t => counts[t]).map(t => ({ id: t, label: TYPE_LABEL[t] })),
  ]

  return (
    <div className="dbg-body">
      <section className="dbg-list" aria-label="Danh sách sự kiện">
        <div className="dbg-list-head">
          <div className="dbg-toolbar">
            <input type="search" className="fl-search" placeholder="Lọc theo tên, URL, mã lỗi" value={query} onChange={e => setQuery(e.target.value)} aria-label="Lọc sự kiện" />
            <button type="button" className="btn btn-outline btn-sm" onClick={() => { setSelectedId(null); onClear() }} title="Chỉ xóa trên màn hình này. Mini app vẫn gửi, log mới hiện ngay ở trên cùng.">Xóa log hiện tại ({events.length.toLocaleString('vi-VN')})</button>
          </div>
          <div className="dbg-chips" role="tablist" aria-label="Loại sự kiện">
            {chips.map(c => (
              <button key={c.id} type="button" role="tab" aria-selected={type === c.id} className={`dbg-chip${type === c.id ? ' is-on' : ''}`} onClick={() => setType(c.id)}>
                {c.label} <span>{counts[c.id] ?? 0}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="dbg-rows" role="listbox" aria-label="Sự kiện, mới nhất ở trên" ref={rowsRef}>
          {rows.map(e => {
            const start = (Date.parse(e.at) - t0) / span
            const width = (e.duration_ms ?? 0) / span
            const fail = isFailure(e)
            return (
              <button key={e.id} type="button" role="option" aria-selected={e.id === selected?.id} className={`dbg-row${fail ? ' is-fail' : ''}${isFresh(e.id) ? ' is-new' : ''}`} onClick={() => setSelectedId(e.id)}>
                <span className="fl-line-time">{clock(e.at)}</span>
                <span className={`dbg-type t-${e.type}`}>{TYPE_LABEL[e.type]}</span>
                <span className="dbg-row-main">
                  <span className="dbg-row-title">{e.name || '—'}</span>
                  <span className="dbg-bar"><span className={`t-${e.type}`} style={{ left: `${start * 100}%`, width: e.duration_ms ? `max(3px, ${width * 100}%)` : '3px' }} /></span>
                </span>
                <span className={`dbg-result${fail ? ' is-danger' : (e.duration_ms ?? 0) >= 800 ? ' is-warning' : ''}`}>{resultText(e)}</span>
              </button>
            )
          })}
          {!filtered.length && <p className="fl-empty">Không có sự kiện nào khớp bộ lọc.</p>}
        </div>
        <p className="fl-note dbg-note">Thanh màu dưới mỗi dòng: thời điểm bắt đầu và thời lượng trong phiên (0 – {ms(span)}).</p>
      </section>

      <section className="dbg-detail" aria-label="Chi tiết sự kiện">
        {selected ? (
          <>
            <div className="dbg-detail-head">
              <div>
                <span className={`dbg-type t-${selected.type}`}>{TYPE_LABEL[selected.type]}</span>
                <h2>{selected.name || '—'}</h2>
                <span className={`dbg-result${isFailure(selected) ? ' is-danger' : ''}`}>{clock(selected.at)} · {resultText(selected)}</span>
              </div>
              <div className="dbg-detail-actions">
                <div className="segmented" role="tablist" aria-label="Cách xem">
                  <button type="button" role="tab" aria-selected={view === 'tree'} className={view === 'tree' ? 'active' : ''} onClick={() => setView('tree')}>Cây JSON</button>
                  <button type="button" role="tab" aria-selected={view === 'text'} className={view === 'text' ? 'active' : ''} onClick={() => setView('text')}>Văn bản</button>
                </div>
                {view === 'tree' && <>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setOpenDepth(99); setTreeKey(k => k + 1) }}>Mở hết</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setOpenDepth(1); setTreeKey(k => k + 1) }}>Thu gọn</button>
                </>}
                <button type="button" className="btn btn-outline btn-sm" onClick={async () => { await copyText(text); setCopied(true); window.setTimeout(() => setCopied(false), 1500) }}>{copied ? 'Đã copy' : 'Copy JSON'}</button>
              </div>
            </div>
            <div className="dbg-detail-body">
              {masked === null || masked === undefined ? <p className="fl-muted">Sự kiện không có dữ liệu.</p>
                : view === 'tree' ? <JsonTree key={`${selected.id}-${treeKey}`} value={masked} openDepth={openDepth} />
                  : <pre className="fl-raw"><MaskedText text={text} /></pre>}
            </div>
          </>
        ) : <p className="fl-empty">Chọn một sự kiện để xem chi tiết.</p>}
      </section>
    </div>
  )
}
