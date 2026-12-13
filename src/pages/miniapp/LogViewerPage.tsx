import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useFeedbackLog, type LoadedLog } from '../../context/FeedbackLogContext'
import { LogFileBar, MaskedText, NoLog } from '../../components/miniapp/LogImport'
import JsonTree from '../../components/miniapp/JsonTree'
import { entryFields, type LogEntry } from '../../lib/feedbackLog/parse'
import { appLabel, shortAppId } from '../../lib/feedbackLog/analyze'
import { copyText } from '../../lib/clipboard'
import { cnsLineRole } from '../../lib/feedbackLog/cornerstone'
import FlowPanel from '../../components/miniapp/FlowPanel'
import { appsWithFlow } from '../../lib/feedbackLog/flow'
import '../../styles/miniapp.scss'

const PAGE = 400

const KIND_LABEL: Record<LogEntry['kind'], string> = {
  feedback: 'Góp ý', open: 'Mở app', screen: 'Màn hình', http: 'HTTP', cns: 'Cornerstone', tracking: 'Lỗi nghiệp vụ',
  load: 'Load time', version: 'Version', error: 'ERROR', app: 'Mini app', system: 'Hệ thống',
}

export default function LogViewerPage() {
  const { log } = useFeedbackLog()
  return (
    <main className="page fl-page fl-viewer-page">
      {log && <h1 className="sr-only">Xem log feedback</h1>}
      {log ? <><LogFileBar /><Viewer log={log} /></> : <NoLog />}
    </main>
  )
}

const sourceOf = (e: LogEntry, names: Record<string, string>) => (e.http ? e.http.method : e.appId ? appLabel(names, e.appId) : e.service ?? e.modules[e.modules.length - 1] ?? '')

/** Cornerstone request / response lines get their own label and colour. */
function kindOf(e: LogEntry): { label: string, cls: string } {
  if (e.kind === 'http' || e.kind === 'cns') {
    const role = cnsLineRole(e)
    if (role?.tone === 'req') return { label: 'CNS request', cls: ' role-req' }
    if (role?.tone === 'res' && e.message.startsWith('cornerstone::')) return { label: 'CNS response', cls: ' role-res' }
    if (e.message.startsWith('cornerstone::')) return { label: `CNS ${/^cornerstone::(\w+)/.exec(e.message)![1]}`, cls: '' }
  }
  return { label: KIND_LABEL[e.kind], cls: '' }
}

/** +120, +1,4 s; lines are sometimes written out of order, so the gap can be negative. */
const gapText = (gap: number) => {
  const abs = Math.abs(gap)
  return `${gap < 0 ? '−' : '+'}${abs >= 1000 ? (abs / 1000).toFixed(1).replace('.', ',') + ' s' : abs}`
}

function Viewer({ log }: { log: LoadedLog }) {
  const { entries } = log.parsed
  const names = log.overview.appNames
  const [params, setParams] = useSearchParams()
  const [query, setQuery] = useState('')
  const [onlyImportant, setOnlyImportant] = useState(false)
  const [hideNoise, setHideNoise] = useState(true)
  const [level, setLevel] = useState('')
  const [app, setApp] = useState(() => params.get('app') ?? '')
  /** Which visit of `app` the flow opens on (the moment clicked in the session flow) */
  const [appAt, setAppAt] = useState<number | undefined>(() => (params.get('at') ? Number(params.get('at')) : undefined))
  /** Set from a flow panel (here, or Tổng quan via ?from&to&screen): only lines of one screen's time span */
  const [range, setRangeState] = useState<{ start: number, end: number, label: string } | null>(() => {
    const start = Number(params.get('from')), end = Number(params.get('to'))
    return Number.isFinite(start) && Number.isFinite(end) && end > start && params.get('from') ? { start, end, label: params.get('screen') ?? '' } : null
  })
  const setRange = (next: { start: number, end: number, label: string } | null) => {
    setRangeState(next)
    if (!next && params.has('from')) {
      const p = new URLSearchParams(params); p.delete('from'); p.delete('to'); p.delete('screen'); setParams(p, { replace: true })
    }
  }
  // Picking another mini app drops the screen filter. Compared with the last app, not "first run",
  // so a filter from the URL survives React running effects twice in development
  const lastApp = useRef(app)
  useEffect(() => {
    if (lastApp.current === app) return
    lastApp.current = app
    setRange(null)
  }, [app])
  const [limit, setLimit] = useState(PAGE)
  const [view, setView] = useState<'fields' | 'raw'>('fields')
  const [copied, setCopied] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)

  const selectedIndex = Number(params.get('line') ?? NaN)
  const selected = Number.isInteger(selectedIndex) ? entries[selectedIndex] : undefined

  const levels = useMemo(() => [...new Set(entries.map(e => e.level))], [entries])
  // Mini apps the log can draw a flow for (an open or a screen event names them), most lines first.
  // Old app versions log no such events: their apps stay out of the picker.
  const apps = useMemo(() => {
    const drawable = appsWithFlow(log.parsed)
    const n = new Map<string, number>()
    for (const e of entries) for (const a of e.apps) if (drawable.has(a)) n.set(a, (n.get(a) ?? 0) + 1)
    return [...n.entries()].sort((a, b) => b[1] - a[1])
  }, [entries, log.parsed])
  const counts = useMemo(() => ({
    important: entries.filter(e => e.important).length,
    noise: entries.filter(e => e.noise).length,
  }), [entries])

  // Lines the native Cornerstone SDK writes (cornerstone::init, the /v1/app request, parsedData, tracking) name no
  // app; the Cornerstone report ties them to the mini app whose block asked, so the app filter keeps them
  const cnsLines = useMemo(() => new Set(app ? log.cns.calls.filter(c => c.appId === app).flatMap(c => c.entryIndexes) : []), [log, app])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return entries.filter(e =>
      (!onlyImportant || e.important)
      && (!hideNoise || !e.noise || e.index === selectedIndex)
      && (!level || e.level === level)
      && (!app || e.apps.includes(app) || cnsLines.has(e.index) || e.index === selectedIndex)
      && (!range || (e.time >= range.start && e.time < range.end))
      && (!q || e.raw.toLowerCase().includes(q) || kindOf(e).label.toLowerCase().includes(q)))
  }, [entries, query, onlyImportant, hideNoise, level, app, cnsLines, range, selectedIndex])

  // Make sure the selected line is rendered, then bring it into view
  const selectedPos = selected ? filtered.findIndex(e => e.index === selected.index) : -1
  useEffect(() => { if (selectedPos >= limit) setLimit(Math.ceil((selectedPos + 1) / PAGE) * PAGE) }, [selectedPos, limit])
  /** Set by "dòng log →" in the flow: the next selection is brought to the top, not just into view */
  const jumpRef = useRef(false)
  const filtersRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!selected) return
    const list = listRef.current
    const line = list?.querySelector<HTMLElement>(`[data-index="${selected.index}"]`)
    if (!list || !line) return
    if (jumpRef.current) {
      jumpRef.current = false
      filtersRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      list.scrollTop += line.getBoundingClientRect().top - list.getBoundingClientRect().top
      list.focus({ preventScroll: true })
    } else {
      line.scrollIntoView({ block: 'nearest' })
    }
  }, [selected?.index, limit])

  const jumpTo = (index: number) => { jumpRef.current = true; select(entries[index]) }
  const select = (e: LogEntry) => { const next = new URLSearchParams(params); next.set('line', String(e.index)); setParams(next, { replace: true }) }
  const shown = filtered.slice(0, limit)
  // A Cornerstone request and its response sit side by side as two tabs of the same panel
  const pair = selected ? pairOf(log, selected.index) : null
  const [showPair, setShowPair] = useState(false)
  useEffect(() => setShowPair(false), [selectedIndex])
  const detail = showPair && pair?.target !== undefined ? entries[pair.target] : selected
  const fields = useMemo(() => (detail ? entryFields(detail) : null), [detail])

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const pos = selectedPos + (event.key === 'ArrowDown' ? 1 : -1)
    const next = filtered[Math.max(0, Math.min(filtered.length - 1, pos))]
    if (next) select(next)
  }

  return (
    <div className="fl-viewer">
      <div className="fl-appbar">
        <label htmlFor="fl-app" className="fl-appbar-label">Mini app</label>
        <select id="fl-app" className="fl-app-select" value={app} onChange={e => { setApp(e.target.value); setAppAt(undefined) }}>
          <option value="">Mọi mini app (cả phiên)</option>
          {app && !apps.some(([a]) => a === app) && <option value={app}>{appLabel(names, app)} ({shortAppId(app)})</option>}
          {apps.map(([a, n]) => <option key={a} value={a}>{appLabel(names, a)} ({shortAppId(a)}) · {n.toLocaleString('vi-VN')} dòng</option>)}
        </select>
        <span className="fl-muted">Chọn một mini app để xem luồng và log của riêng app đó. Luồng cả phiên ở tab Tổng quan.</span>
      </div>

      {/* The whole-session flow lives in Tổng quan; here only one app's own flow */}
      {app && <FlowPanel log={log} appId={app} at={appAt} range={range} onRange={setRange} onLine={jumpTo} onApp={(a, t) => { setApp(a); setAppAt(t) }} />}

      <div ref={filtersRef} className="fl-filters" role="search" aria-label="Bộ lọc">
        <input type="search" className="fl-search" placeholder="Tìm trong log: URL, mã lỗi, appId…" value={query} onChange={e => { setQuery(e.target.value); setLimit(PAGE) }} aria-label="Tìm trong log" />
        <label className="fl-check"><input type="checkbox" checked={onlyImportant} onChange={e => setOnlyImportant(e.target.checked)} /> Chỉ dòng quan trọng ({counts.important.toLocaleString('vi-VN')})</label>
        <label className="fl-check"><input type="checkbox" checked={hideNoise} onChange={e => setHideNoise(e.target.checked)} /> Ẩn log nền ({counts.noise.toLocaleString('vi-VN')})</label>
        <select value={level} onChange={e => setLevel(e.target.value)} aria-label="Mức log">
          <option value="">Mọi mức</option>
          {levels.map(l => <option key={l} value={l}>{l} ({entries.filter(e => e.level === l).length})</option>)}
        </select>
        {range && <button type="button" className="fl-range-chip" onClick={() => setRange(null)} aria-label={`Bỏ lọc theo màn hình ${range.label}`}>Màn hình {range.label} ×</button>}
        <span className="fl-muted fl-count" aria-live="polite">{filtered.length.toLocaleString('vi-VN')} / {entries.length.toLocaleString('vi-VN')} dòng</span>
      </div>

      <div className="fl-viewer-body">
        <div ref={listRef} className="fl-lines" role="listbox" aria-label="Các dòng log" tabIndex={0} onKeyDown={onKeyDown} aria-activedescendant={selected ? `line-${selected.index}` : undefined}>
          {shown.map((e, i) => {
            const prev = shown[i - 1]
            const gap = prev ? e.time - prev.time : 0
            const kind = kindOf(e)
            return (
              <div key={e.index}>
                {prev && prev.batch !== e.batch && <div className="fl-batch">Lô {e.batch}</div>}
                <div id={`line-${e.index}`} data-index={e.index} role="option" aria-selected={e.index === selected?.index} className={`fl-line kind-${e.kind}${kind.cls}${e.level === 'ERROR' ? ' is-error' : ''}`} onClick={() => select(e)}>
                  <span className="fl-line-time">{e.clock}</span>
                  <span className={`fl-line-gap${gap >= 5000 ? ' is-long' : ''}`}>{prev ? gapText(gap) : ''}</span>
                  <span className="fl-line-kind">{kind.label}</span>
                  <span className="fl-line-src" title={e.appId ?? e.modules.join(' › ')}>{sourceOf(e, names)}</span>
                  <span className="fl-line-msg">{e.http ? e.http.path : e.message.slice(0, 220)}</span>
                </div>
              </div>
            )
          })}
          {!shown.length && <p className="fl-empty">Không có dòng nào khớp bộ lọc.</p>}
          {filtered.length > limit && <button type="button" className="btn btn-outline btn-sm fl-more" onClick={() => setLimit(limit + PAGE)}>Hiện thêm {Math.min(PAGE, filtered.length - limit)} dòng</button>}
        </div>

        <aside className="fl-detail" aria-label="Chi tiết dòng log">
          {selected && fields ? (
            <>
              <div className="fl-detail-head">
                <div>
                  <strong>{selected.clock}</strong> <span className="tag">{kindOf(selected).label}</span> <span className="tag">{selected.level}</span>
                  <div className="fl-muted">Dòng {selected.line.toLocaleString('vi-VN')} trong file · lô {selected.batch}{selected.appId ? ` · ${appLabel(names, selected.appId)}` : ''}{selected.build ? ` #${selected.build}` : ''}</div>
                </div>
                <div className="fl-detail-actions">
                  <div className="segmented" role="tablist" aria-label="Cách xem">
                    <button type="button" role="tab" aria-selected={view === 'fields'} className={view === 'fields' ? 'active' : ''} onClick={() => setView('fields')}>Đã tách trường</button>
                    <button type="button" role="tab" aria-selected={view === 'raw'} className={view === 'raw' ? 'active' : ''} onClick={() => setView('raw')}>Dòng gốc</button>
                  </div>
                  <button type="button" className="btn btn-outline btn-sm" onClick={async () => { await copyText(view === 'raw' ? detail!.raw : JSON.stringify(fields, null, 2)); setCopied(true); window.setTimeout(() => setCopied(false), 1500) }}>{copied ? 'Đã copy' : 'Copy'}</button>
                </div>
              </div>
              {pair && <PairTabs log={log} pair={pair} index={selected.index} showPair={showPair} onShow={setShowPair} onGo={i => select(entries[i])} />}
              {view === 'fields' ? <JsonTree key={detail!.index} value={fields} /> : <pre className="fl-raw"><MaskedText text={detail!.raw} /></pre>}
            </>
          ) : (
            <p className="fl-empty">Chọn một dòng để xem chi tiết. Dùng phím ↑ ↓ để chuyển dòng.</p>
          )}
        </aside>
      </div>
    </div>
  )
}

interface Pair { isRequest: boolean, target?: number }

/** For a Cornerstone request line: its response line, and back. */
function pairOf(log: LoadedLog, index: number): Pair | null {
  const asRequest = log.cns.calls.find(c => c.requestEntry === index)
  if (asRequest) return { isRequest: true, target: asRequest.responseEntry }
  const asResponse = log.cns.calls.find(c => c.responseEntry === index)
  return asResponse ? { isRequest: false, target: asResponse.requestEntry } : null
}

/** Two tabs, Request and Response, so the response is one click away without leaving the line. */
function PairTabs({ log, pair, index, showPair, onShow, onGo }: { log: LoadedLog, pair: Pair, index: number, showPair: boolean, onShow: (v: boolean) => void, onGo: (index: number) => void }) {
  const entries = log.parsed.entries
  const other = pair.target !== undefined ? entries[pair.target] : undefined
  const gap = other ? `${pair.isRequest ? '+' : '−'}${Math.abs(other.time - entries[index].time)} ms` : ''
  const req = { active: pair.isRequest !== showPair, entry: pair.isRequest ? entries[index] : other }
  const res = { active: pair.isRequest === showPair, entry: pair.isRequest ? other : entries[index] }
  const tab = (kind: 'req' | 'res', t: typeof req) => (
    <button
      type="button" role="tab" aria-selected={t.active}
      className={`fl-pair-tab is-${kind}${t.active ? ' active' : ''}`}
      disabled={!t.entry}
      title={t.entry ? `Dòng ${t.entry.line.toLocaleString('vi-VN')} · ${t.entry.clock}` : 'Log không có dòng cornerstone::parsedData cho request này'}
      onClick={() => onShow(!showPair)}
    >
      <span className="fl-pair-dot" />
      <strong>{kind === 'req' ? 'Request' : 'Response'}</strong>
      <span className="fl-pair-sub">{t.entry ? (t.entry.index === index ? 'dòng đang chọn' : gap) : 'không có trong log'}</span>
    </button>
  )
  return (
    <div className="fl-pair">
      <div className="fl-pair-tabs" role="tablist" aria-label="Request và response">
        {tab('req', req)}
        {tab('res', res)}
      </div>
      {showPair && other && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onGo(other.index)}>Chọn dòng {other.line.toLocaleString('vi-VN')} trong danh sách</button>
      )}
    </div>
  )
}
