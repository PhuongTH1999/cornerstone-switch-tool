import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useFeedbackLog } from '../../context/FeedbackLogContext'
import { WebadminError, fetchApps, fetchLog, fetchScanList, fetchStatus, rangeBounds, rangeKey, rangeProblem, scanLog, todayChoice, vnDay, type RangeChoice, type ScanListResult } from '../../lib/webadmin/client'
import { ENVS, ENV_LABEL, SCAN_MAX_APPS, SCAN_MAX_LOGS_PER_APP, type WebadminEnv } from '../../lib/webadmin/feedbackProxy'
import { aggregateScan, triggerText, type AppScan, type RefSetRow, type ScanLogResult } from '../../lib/feedbackLog/refScan'
import type { CnsMountState } from '../../lib/feedbackLog/cornerstone'
import Icon from '../../components/Icon'
import AppPicker, { type AppCatalog } from '../../components/miniapp/AppPicker'
import RangePicker from '../../components/miniapp/RangePicker'
import AiSetupHint from '../../components/miniapp/AiSetupHint'
import HelperNotice, { HelperLost } from '../../components/miniapp/HelperNotice'
import { isLinkCode } from '../../lib/helper/link'
import { useHelper } from '../../lib/helper/useHelper'
import '../../styles/miniapp.scss'

/** Before the first log is timed: about this long per log (download ~2 MB + read) */
const GUESS_MS_PER_LOG = 2300
const SETS_SHOWN = 5
/** A list only this many rows longer shows whole */
const SETS_SLACK = 2
const APPS_KEY = 'miniapp.scanApps'
const UNKNOWN_TRIGGER = triggerText(null)
const STATE_TEXT: Record<CnsMountState, { label: string, cls: string }> = {
  request: { label: 'có request', cls: 'tag-success' },
  response: { label: 'chỉ có response', cls: '' },
  none: { label: 'không request', cls: 'tag-warning' },
}

type CliState = { kind: 'checking' } | { kind: 'web' } | { kind: 'missing' } | { kind: 'login' } | { kind: 'error', message: string } | { kind: 'ok' }
interface Scan {
  /** env|range|day|apps the scan was for */
  key: string
  env: WebadminEnv
  apps: string[]
  total: number
  done: number
  results: ScanLogResult[]
  /** Logs that could not be read (no log, download failed…) */
  failed: number
  running: boolean
  startedAt: number
  error: string
}

// Kept while the tab is open, so opening a sample log and coming back keeps the results
const memory: { env: WebadminEnv | null, range: RangeChoice | null, scan: Scan | null } = { env: null, range: null, scan: null }

function savedApps(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(APPS_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, SCAN_MAX_APPS) : []
  } catch { return [] }
}
const saveApps = (apps: string[]) => { try { localStorage.setItem(APPS_KEY, JSON.stringify(apps)) } catch { /* not remembered */ } }

const minutes = (ms: number) => (ms < 60_000 ? `${Math.max(5, Math.round(ms / 5000) * 5)} giây` : `${Math.round(ms / 60_000)} phút`)

/**
 * Quét log: reads the feedback logs of the chosen mini apps one by one (on this machine, through the
 * Webadmin CLI) and lists where a screen or a tap mounted blocks of 2+ refIDs at once.
 */
export default function ScanPage() {
  const navigate = useNavigate()
  const { loadText } = useFeedbackLog()
  const today = vnDay(Date.now())
  const [cli, setCli] = useState<CliState>({ kind: 'checking' })
  const [env, setEnv] = useState<WebadminEnv | null>(memory.env)
  const [range, setRange] = useState<RangeChoice>(() => memory.range ?? { ...todayChoice(today), preset: '7d' })
  const problem = rangeProblem(range, today)
  const [apps, setAppsState] = useState<string[]>(savedApps)
  const setApps = (next: string[]) => { setAppsState(next); saveApps(next) }
  const [catalog, setCatalog] = useState<AppCatalog | null>(null)
  const [list, setList] = useState<{ key: string, data: ScanListResult } | null>(null)
  const [listing, setListing] = useState(false)
  const [listError, setListError] = useState('')
  const [scan, setScanState] = useState<Scan | null>(memory.scan)
  const setScan = (update: (s: Scan | null) => Scan | null) => setScanState(s => { const next = update(s); memory.scan = next; return next })
  const stop = useRef(false)
  const [opening, setOpening] = useState('')
  const [openError, setOpenError] = useState('')
  const { epoch } = useHelper()

  const check = useCallback(async () => {
    setCli({ kind: 'checking' })
    try {
      const s = await fetchStatus()
      if (!s) return setCli({ kind: 'web' })
      if (!s.installed) return setCli({ kind: 'missing' })
      if (!s.loggedIn && !s.expired) return setCli({ kind: 'login' })
      setEnv(e => e ?? s.env ?? 'production')
      setCli({ kind: 'ok' })
    } catch (err) {
      setCli({ kind: 'error', message: err instanceof Error ? err.message : 'Không kiểm tra được Webadmin CLI.' })
    }
  }, [])
  // Again when the helper is connected or comes back
  useEffect(() => { void check() }, [check, epoch])
  useEffect(() => { memory.env = env; memory.range = range }, [env, range])
  // Leaving the page stops a running scan (what was read so far stays)
  useEffect(() => () => {
    stop.current = true
    if (memory.scan?.running) memory.scan = { ...memory.scan, running: false }
  }, [])

  useEffect(() => {
    if (cli.kind !== 'ok' || !env) return
    let cancelled = false
    fetchApps(env).then(c => { if (!cancelled) setCatalog(c) }, () => { if (!cancelled) setCatalog({ teams: [], apps: [] }) })
    return () => { cancelled = true }
  }, [cli.kind, env])

  const listKey = env && apps.length && !problem ? `${env}|${rangeKey(range)}|${today}|${[...apps].sort().join(',')}` : ''
  // How many logs the choice means, before scanning
  useEffect(() => {
    if (cli.kind !== 'ok' || !env || !listKey) { setList(null); return }
    let cancelled = false
    setListing(true)
    setListError('')
    const timer = setTimeout(() => {
      const { from, to } = rangeBounds(range, today)
      fetchScanList(env, from, to, apps)
        .then(data => { if (!cancelled) setList({ key: listKey, data }) })
        .catch(err => {
          if (cancelled) return
          if (err instanceof WebadminError && err.code === 'not_logged_in') setCli({ kind: 'login' })
          setListError(err instanceof Error ? err.message : 'Không đếm được feedback.')
        })
        .finally(() => { if (!cancelled) setListing(false) })
    }, 500)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [cli.kind, listKey])

  const current = list && list.key === listKey ? list.data : null
  const autoIds = useMemo(() => [...new Set(current?.apps.flatMap(a => a.autoIds) ?? [])], [current])
  const running = scan?.running ?? false

  const start = async () => {
    if (!env || !current || !autoIds.length) return
    stop.current = false
    const startedAt = Date.now()
    setScan(() => ({ key: listKey, env, apps, total: autoIds.length, done: 0, results: [], failed: 0, running: true, startedAt, error: '' }))
    for (const autoId of autoIds) {
      if (stop.current) break
      try {
        const result = await scanLog(env, autoId)
        setScan(s => s && { ...s, done: s.done + 1, results: [...s.results, result] })
      } catch (err) {
        if (err instanceof WebadminError && err.code === 'not_logged_in') {
          setCli({ kind: 'login' })
          setScan(s => s && { ...s, error: 'Phiên Webadmin hết hạn giữa chừng. Đăng nhập lại rồi quét tiếp.' })
          break
        }
        if (err instanceof WebadminError && isLinkCode(err.code)) {
          setScan(s => s && { ...s, error: 'Mất kết nối với máy của bạn giữa chừng. Kết nối lại rồi quét tiếp.' })
          break
        }
        setScan(s => s && { ...s, done: s.done + 1, failed: s.failed + 1 })
      }
    }
    setScan(s => s && { ...s, running: false })
  }

  const openSample = async (autoId: string) => {
    if (!scan) return
    setOpening(autoId)
    setOpenError('')
    try {
      const res = await fetchLog(scan.env, autoId)
      await loadText(res.text, res.fileName, `Webadmin · ${ENV_LABEL[res.env]} · #${autoId}`, res.detail, res.masked)
      navigate('/miniapp/feedback/cornerstone#mount-h')
    } catch (err) {
      setOpenError(err instanceof Error ? err.message : 'Không mở được log.')
    } finally {
      setOpening('')
    }
  }

  const perLog = scan && scan.done ? (Date.now() - scan.startedAt) / scan.done : GUESS_MS_PER_LOG

  return (
    <main className="page sc-page">
      <header className="sc-head">
        <h1 className="page-title">Quét log feedback</h1>
        <p className="mh-sub">Tải log feedback của các mini app đã chọn, tìm chỗ một màn hình hoặc một lần bấm gắn block của từ 2 refID trở lên.</p>
      </header>

      {cli.kind === 'checking' && <p className="mh-note" role="status">Đang kiểm tra Webadmin CLI trên máy bạn…</p>}
      {cli.kind === 'web' && <HelperNotice what="quét log feedback" />}
      {cli.kind !== 'web' && cli.kind !== 'checking' && <HelperLost />}
      {cli.kind === 'missing' && <p className="notice">Chưa cài Webadmin CLI. Cài bằng <code>npm i -g @momo-platform/webadmin-cli</code>, chạy <code>webadmin login</code>, rồi tải lại trang.</p>}
      {(cli.kind === 'login' || cli.kind === 'error') && (
        <div className={`notice ${cli.kind === 'login' ? 'notice-warning' : 'notice-danger'} mh-login`} role="alert">
          <span>{cli.kind === 'login' ? <><strong>Cần đăng nhập Webadmin.</strong> Chạy <code>webadmin login</code> trong terminal, xong bấm Thử lại.</> : cli.message}</span>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => void check()}>Thử lại</button>
        </div>
      )}
      {(cli.kind === 'missing' || cli.kind === 'login') && <AiSetupHint />}

      {cli.kind === 'ok' && env && (
        <>
          <section className="panel sc-form" aria-label="Chọn phạm vi quét">
            <AppPicker catalog={catalog} value={apps} onChange={setApps} max={SCAN_MAX_APPS} disabled={running} />
            <RangePicker label="Thời gian" value={range} onChange={setRange} today={today} disabled={running} />
            <div className="sc-field">
              <label htmlFor="sc-env">Môi trường</label>
              <select id="sc-env" value={env} onChange={e => setEnv(e.target.value as WebadminEnv)} disabled={running}>
                {ENVS.map(v => <option key={v} value={v}>{ENV_LABEL[v]}</option>)}
              </select>
            </div>
            <p className="sc-estimate" aria-live="polite">
              {!apps.length ? 'Chọn mini app để quét. Team của bạn nằm trên cùng.'
                : problem ? ''
                : listing ? 'Đang đếm feedback…'
                  : listError ? <span className="mh-error">{listError}</span>
                    : current ? <>{autoIds.length ? `${autoIds.length} feedback · khoảng ${minutes(autoIds.length * GUESS_MS_PER_LOG)}` : 'Không có feedback nào trong khoảng này'}
                      {current.apps.some(a => a.total > SCAN_MAX_LOGS_PER_APP) && ` · mỗi app lấy ${SCAN_MAX_LOGS_PER_APP} feedback mới nhất`}</> : ''}
            </p>
            {running
              ? <button type="button" className="btn btn-outline" onClick={() => { stop.current = true }}>Dừng</button>
              : <button type="button" className="btn btn-primary" onClick={() => void start()} disabled={!autoIds.length || listing}><Icon name="search" size={16} />Quét</button>}
          </section>

          {scan && <Progress scan={scan} perLog={perLog} />}
          {openError && <p className="notice notice-danger" role="alert">{openError}</p>}
          {scan && <Results scan={scan} opening={opening} onOpen={id => void openSample(id)} />}
        </>
      )}
    </main>
  )
}

function Progress({ scan, perLog }: { scan: Scan, perLog: number }) {
  const pct = scan.total ? Math.round((scan.done / scan.total) * 100) : 0
  const left = scan.total - scan.done
  return (
    <section className="panel sc-progress" aria-label="Tiến độ quét">
      <div className="sc-progress-head">
        <strong>{scan.running ? `Đang quét ${scan.done}/${scan.total} log` : scan.done < scan.total ? `Đã dừng ở ${scan.done}/${scan.total} log` : `Đã quét ${scan.total} log`}</strong>
        <span className="fl-muted">
          {scan.running && left > 0 ? `còn khoảng ${minutes(left * perLog)}` : ''}
          {scan.failed > 0 && ` · ${scan.failed} feedback không đọc được log`}
        </span>
      </div>
      <div className="sc-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Đã quét"><span style={{ width: `${pct}%` }} /></div>
      {scan.error && <p className="mh-error">{scan.error}</p>}
    </section>
  )
}

function Results({ scan, opening, onOpen }: { scan: Scan, opening: string, onOpen: (autoId: string) => void }) {
  const all = useMemo(() => aggregateScan(scan.results), [scan.results])
  const chosen = new Set(scan.apps)
  const mine = all.filter(a => chosen.has(a.appKey))
  const others = all.filter(a => !chosen.has(a.appKey))
  const judged = scan.results.filter(r => r.mounts > 0).length
  const clean = scan.apps.filter(a => !mine.some(m => m.appKey === a))
  if (!scan.results.length) return null
  return (
    <>
      <p className="fl-muted sc-summary">
        {judged} / {scan.results.length} log có dòng gắn block (<code>package_version_metric</code>); log không có dòng này thì không xét được.
      </p>
      {mine.map(app => <AppCard key={app.appKey} app={app} scanned={scan.results.length} running={scan.running} opening={opening} onOpen={onOpen} />)}
      {!scan.running && clean.length > 0 && (
        <AppList title={`Không thấy lượt gắn từ 2 refID ở ${clean.length} app`} items={clean.map(a => ({ key: a, text: a }))} />
      )}
      {others.length > 0 && (
        <AppList muted title={`Cũng thấy trong cùng các log, ở ${others.length} app khác người dùng mở trong phiên`}
          items={others.map(a => ({ key: a.appKey, text: a.appKey, note: `${a.count} lượt` }))} />
      )}
    </>
  )
}

/** The two most common taps or screens; "Không rõ lần bấm" only when nothing else is known */
function knownTriggers(triggers: RefSetRow['triggers']): RefSetRow['triggers'] {
  const known = triggers.filter(t => t.text !== UNKNOWN_TRIGGER)
  return (known.length ? known : triggers).slice(0, 2)
}

/** A wrapping list of app keys; long lists show the first ones and a "Xem tất cả" */
const LIST_FIRST = 16
function AppList({ title, items, muted }: { title: string, items: Array<{ key: string, text: string, note?: string }>, muted?: boolean }) {
  const [all, setAll] = useState(false)
  const folds = items.length > LIST_FIRST + 4
  const shown = all || !folds ? items : items.slice(0, LIST_FIRST)
  return (
    <div className={`sc-applist${muted ? ' is-muted' : ''}`}>
      <p className="sc-applist-title">{title}</p>
      <ul className="sc-applist-items">
        {shown.map(i => <li key={i.key}><code>{i.text}</code>{i.note && <span className="fl-muted"> {i.note}</span>}</li>)}
        {folds && (
          <li><button type="button" className="tp-clear" onClick={() => setAll(a => !a)} aria-expanded={all}>{all ? 'Thu gọn' : `Xem tất cả ${items.length}`}</button></li>
        )}
      </ul>
    </div>
  )
}

function AppCard({ app, scanned, running, opening, onOpen }: { app: AppScan, scanned: number, running: boolean, opening: string, onOpen: (autoId: string) => void }) {
  const [all, setAll] = useState(false)
  const folds = app.sets.length > SETS_SHOWN + SETS_SLACK
  const sets = all || !folds ? app.sets : app.sets.slice(0, SETS_SHOWN)
  return (
    <section className="panel sc-app" aria-labelledby={`sc-${app.appKey}`}>
      <div className="sc-app-head">
        <h2 id={`sc-${app.appKey}`} className="fl-h2"><code>{app.appKey}</code> · {app.count} lượt gắn từ 2 refID trong {app.logs.length}/{scanned} log</h2>
        <span className="sc-pkgs">{app.packages.map(p => <span key={p} className="tag">{p}</span>)}</span>
      </div>
      <div className="fl-table-wrap">
        <table className="fl-table sc-table">
          <thead>
            <tr><th scope="col">Bộ refID gắn cùng lúc</th><th scope="col" className="num">Lượt</th><th scope="col">Có trong</th><th scope="col">Do (hay gặp nhất)</th><th scope="col">Block tải dữ liệu</th><th scope="col"><span className="sr-only">Mở log</span></th></tr>
          </thead>
          <tbody>
            {sets.map(s => (
              <tr key={s.refIds.join('+')}>
                <th scope="row"><code>{s.refIds.join(' + ')}</code></th>
                <td className="num"><strong>{s.count}</strong></td>
                <td>{s.logs.length} log</td>
                <td>{knownTriggers(s.triggers).map(t => <div key={t.text}>{t.text} <span className="fl-muted">({t.count})</span></div>)}</td>
                <td>{s.states.map(st => <div key={st.refId}><code>{st.refId}</code> <span className={`tag ${STATE_TEXT[st.state].cls}`}>{STATE_TEXT[st.state].label}</span></div>)}</td>
                <td>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => onOpen(s.logs[0])} disabled={running || !!opening}>
                    {opening === s.logs[0] ? 'Đang mở…' : 'Mở log mẫu'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {folds && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAll(a => !a)} aria-expanded={all}>
          {all ? 'Thu gọn' : `Xem tất cả ${app.sets.length} bộ refID`}
        </button>
      )}
    </section>
  )
}
