import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useFeedbackLog, type LoadedLog } from '../../context/FeedbackLogContext'
import { LogDropzone, LogFileBar, MaskedText } from '../../components/miniapp/LogImport'
import JsonTree from '../../components/miniapp/JsonTree'
import { entryFields, type LogEntry } from '../../lib/feedbackLog/parse'
import { appLabel, shortAppId } from '../../lib/feedbackLog/analyze'
import { copyText } from '../../lib/clipboard'
import { cnsLineRole } from '../../lib/feedbackLog/cornerstone'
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
      <header className="page-header">
        <h1 className="page-title">Xem log đầy đủ</h1>
        <p className="page-lead">Lọc theo mức độ, mini app hoặc từ khóa. Bấm một dòng để xem các trường đã tách dưới dạng cây JSON.</p>
      </header>
      {log ? <><LogFileBar /><Viewer log={log} /></> : <LogDropzone />}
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
  const [app, setApp] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [view, setView] = useState<'fields' | 'raw'>('fields')
  const [copied, setCopied] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)

  const selectedIndex = Number(params.get('line') ?? NaN)
  const selected = Number.isInteger(selectedIndex) ? entries[selectedIndex] : undefined

  const levels = useMemo(() => [...new Set(entries.map(e => e.level))], [entries])
  // Every mini app the log talks about, most lines first
  const apps = useMemo(() => {
    const n = new Map<string, number>()
    for (const e of entries) for (const a of e.apps) n.set(a, (n.get(a) ?? 0) + 1)
    return [...n.entries()].sort((a, b) => b[1] - a[1])
  }, [entries])
  const counts = useMemo(() => ({
    important: entries.filter(e => e.important).length,
    noise: entries.filter(e => e.noise).length,
  }), [entries])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return entries.filter(e =>
      (!onlyImportant || e.important)
      && (!hideNoise || !e.noise || e.index === selectedIndex)
      && (!level || e.level === level)
      && (!app || e.apps.includes(app))
      && (!q || e.raw.toLowerCase().includes(q) || kindOf(e).label.toLowerCase().includes(q)))
  }, [entries, query, onlyImportant, hideNoise, level, app, selectedIndex])

  // Make sure the selected line is rendered, then bring it into view
  const selectedPos = selected ? filtered.findIndex(e => e.index === selected.index) : -1
  useEffect(() => { if (selectedPos >= limit) setLimit(Math.ceil((selectedPos + 1) / PAGE) * PAGE) }, [selectedPos, limit])
  useEffect(() => {
    if (!selected) return
    listRef.current?.querySelector(`[data-index="${selected.index}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selected?.index, limit])

  const select = (e: LogEntry) => { const next = new URLSearchParams(params); next.set('line', String(e.index)); setParams(next, { replace: true }) }
  const shown = filtered.slice(0, limit)
  const fields = useMemo(() => (selected ? entryFields(selected) : null), [selected])

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const pos = selectedPos + (event.key === 'ArrowDown' ? 1 : -1)
    const next = filtered[Math.max(0, Math.min(filtered.length - 1, pos))]
    if (next) select(next)
  }

  return (
    <div className="fl-viewer">
      <div className="fl-filters" role="search" aria-label="Bộ lọc">
        <input type="search" className="fl-search" placeholder="Tìm trong log: URL, mã lỗi, appId…" value={query} onChange={e => { setQuery(e.target.value); setLimit(PAGE) }} aria-label="Tìm trong log" />
        <label className="fl-check"><input type="checkbox" checked={onlyImportant} onChange={e => setOnlyImportant(e.target.checked)} /> Chỉ dòng quan trọng ({counts.important.toLocaleString('vi-VN')})</label>
        <label className="fl-check"><input type="checkbox" checked={hideNoise} onChange={e => setHideNoise(e.target.checked)} /> Ẩn log nền ({counts.noise.toLocaleString('vi-VN')})</label>
        <select value={level} onChange={e => setLevel(e.target.value)} aria-label="Mức log">
          <option value="">Mọi mức</option>
          {levels.map(l => <option key={l} value={l}>{l} ({entries.filter(e => e.level === l).length})</option>)}
        </select>
        <select value={app} onChange={e => setApp(e.target.value)} aria-label="Mini app">
          <option value="">Mọi mini app</option>
          {apps.map(([a, n]) => <option key={a} value={a}>{appLabel(names, a)} ({shortAppId(a)}) · {n.toLocaleString('vi-VN')} dòng</option>)}
        </select>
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
                  <button type="button" className="btn btn-outline btn-sm" onClick={async () => { await copyText(view === 'raw' ? selected.raw : JSON.stringify(fields, null, 2)); setCopied(true); window.setTimeout(() => setCopied(false), 1500) }}>{copied ? 'Đã copy' : 'Copy'}</button>
                </div>
              </div>
              <PairLink log={log} index={selected.index} onGo={i => select(entries[i])} />
              {view === 'fields' ? <JsonTree key={selected.index} value={fields} /> : <pre className="fl-raw"><MaskedText text={selected.raw} /></pre>}
            </>
          ) : (
            <p className="fl-empty">Chọn một dòng để xem chi tiết. Dùng phím ↑ ↓ để chuyển dòng.</p>
          )}
        </aside>
      </div>
    </div>
  )
}

/** For a Cornerstone request line: jump to its response, and back. */
function PairLink({ log, index, onGo }: { log: LoadedLog, index: number, onGo: (index: number) => void }) {
  const asRequest = log.cns.calls.find(c => c.requestEntry === index)
  const asResponse = log.cns.calls.find(c => c.responseEntry === index)
  const target = asRequest?.responseEntry ?? asResponse?.requestEntry
  if (target === undefined) return asRequest ? <p className="fl-muted fl-pair">Không có response (cornerstone::parsedData) cho request này trong log.</p> : null
  const e = log.parsed.entries[target]
  return (
    <p className="fl-pair">
      <span className={`tag ${asRequest ? 'cns-res' : 'cns-req'}`}>{asRequest ? 'Response' : 'Request'}</span>{' '}
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => onGo(target)}>Tới dòng {e.line.toLocaleString('vi-VN')} ({e.clock}, {asRequest ? '+' : '−'}{Math.abs(e.time - log.parsed.entries[index].time)} ms)</button>
    </p>
  )
}
