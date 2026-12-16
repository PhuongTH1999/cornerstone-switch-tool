import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { BackToModule, ErrorNotice, StatusTag } from '../../components/automation/parts'
import { useAuth } from '../../context/AuthContext'
import { FEW_SAMPLES, SOURCE_TEXT, appText, deviceText, msText, numText, osText, personText, pkgLabel, runTitle, timeText } from '../../lib/automation/format'
import { defaultMarker, samples, statsByType, type TypeStats } from '../../lib/automation/stats'
import { automationApi, type Iteration, type MarkerStats, type PerfEvent, type RunDetail } from '../../lib/automationApi'
import '../../styles/metrics.scss'
import '../../styles/automation.scss'

const RUNNING_POLL_MS = 10_000

export default function RunDetailPage() {
  const { id = '' } = useParams()
  // Keyed by run: moving to another run starts from an empty page
  return <RunView key={id} id={id} />
}

function RunView({ id }: { id: string }) {
  const { user, can } = useAuth()
  const navigate = useNavigate()
  const { state } = useLocation()
  const [detail, setDetail] = useState<RunDetail | null>(null)
  const [events, setEvents] = useState<PerfEvent[] | null>(null)
  const [eventsError, setEventsError] = useState('')
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [attempt, setAttempt] = useState(0)

  // A run that is still sending is read again until it ends
  useEffect(() => {
    let cancelled = false
    let timer: number | undefined
    const tick = async () => {
      if (document.hidden) { timer = window.setTimeout(tick, RUNNING_POLL_MS); return }
      try {
        const next = await automationApi.run(id)
        if (cancelled) return
        setDetail(next); setError('')
        if (next.run.status === 'running') timer = window.setTimeout(tick, RUNNING_POLL_MS)
      } catch (e) {
        if (!cancelled) setError((e as Error).message)
      }
    }
    void tick()
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [id, attempt])

  // Raw events are large, so they come after the numbers and only once the run has ended
  const ended = detail !== null && detail.run.status !== 'running'
  const loadEvents = useCallback(async () => {
    setEventsError('')
    try { setEvents((await automationApi.run(id, true)).events ?? []) } catch (e) { setEventsError((e as Error).message) }
  }, [id])
  useEffect(() => { if (ended) void loadEvents() }, [ended, loadEvents])
  const types = useMemo(() => statsByType(events ?? []), [events])
  // The server stops a long event list without saying so; then fewer samples arrive than its own stats counted
  const cut = useMemo(() => events !== null && samples(events).length < (detail?.stats ?? []).reduce((sum, item) => sum + item.n, 0), [events, detail])

  const remove = async () => {
    if (!window.confirm('Xóa lần chạy này? Số liệu của nó sẽ mất khỏi biểu đồ và không lấy lại được.')) return
    setDeleting(true)
    try { await automationApi.deleteRun(id); navigate('/automation/runs', { replace: true, state }) }
    catch (e) { setError((e as Error).message); setDeleting(false) }
  }

  if (!detail) return (
    <main className="page au-page metrics">
      <Link to="/automation/runs" state={state} className="au-crumb">Lần chạy</Link>
      {error ? <ErrorNotice message={error} onRetry={() => { setError(''); setAttempt(n => n + 1) }} /> : <p className="au-muted" role="status">Đang tải…</p>}
    </main>
  )

  const { run, iterations, stats } = detail
  const main = stats.find(item => item.name === defaultMarker(stats.map(s => s.name)))
  const canDelete = can('automation', 'manage') || (can('automation', 'edit') && run.createdBy.email === user?.email)
  const failed = run.iterTotal - run.iterOk

  return (
    <main className="page au-page metrics">
      <BackToModule />
      <header className="au-head">
        <div>
          <Link to="/automation/runs" state={state} className="au-crumb">Lần chạy</Link>
          <h1 className="page-title au-title">{runTitle(run)} <StatusTag status={run.status} /></h1>
        </div>
        {canDelete && <button type="button" className="btn btn-danger btn-sm" onClick={() => void remove()} disabled={deleting}>{deleting ? 'Đang xóa…' : 'Xóa lần chạy'}</button>}
      </header>
      {error && <ErrorNotice message={error} onRetry={() => setAttempt(n => n + 1)} />}
      {run.status === 'stale' && <p className="notice">Lần chạy này ngừng gửi trước khi xong, nên số liệu có thể thiếu.</p>}

      <dl className="panel au-facts">
        <Fact label="Máy" value={deviceText(run)} />
        <Fact label="Hệ điều hành" value={osText(run)} />
        <Fact label="Phiên bản app" value={appText(run)} />
        <Fact label="Người gửi" value={personText(run)} title={run.createdBy.email} />
        <Fact label="Bắt đầu" value={timeText(run.startedAt ?? run.createdAt)} />
        <Fact label="Nguồn" value={SOURCE_TEXT[run.source] ?? run.source} />
        {run.branch && <Fact label="Nhánh" value={[run.branch, run.commit?.slice(0, 8)].filter(Boolean).join(' @ ')} />}
      </dl>

      <div className="au-kpis">
        {main && <>
          <div className="panel au-kpi"><span>P50</span><strong>{msText(main.p50)}</strong><small>{main.name}</small></div>
          <div className="panel au-kpi"><span>P90</span><strong>{msText(main.p90)}</strong><small>{main.n} mẫu{main.n < FEW_SAMPLES ? ', còn ít nên P90 gần bằng số lớn nhất' : ''}</small></div>
        </>}
        <div className="panel au-kpi"><span>Vòng đạt</span><strong className={failed > 0 ? 'au-bad' : undefined}>{run.iterTotal ? `${run.iterOk}/${run.iterTotal}` : '—'}</strong><small>{run.iterTotal ? `${failed} vòng lỗi` : 'File ghi tay, không có vòng chạy'}</small></div>
        <div className="panel au-kpi"><span>Case</span><strong>{run.cases.length || '—'}</strong><small>{run.cases.join(', ') || 'Không ghi case'}</small></div>
      </div>

      <section className="metrics-card" aria-labelledby="au-markers">
        <div className="metrics-card-head"><div><h2 id="au-markers">Số liệu theo marker</h2><p className="metrics-meta">CV là độ dao động: càng nhỏ, các lần đo càng giống nhau.</p></div></div>
        {stats.length ? <MarkerTable stats={stats} /> : <p className="metrics-chart-empty">Chưa có marker nào đo được.</p>}
      </section>

      <div className="au-columns">
        {ended && <section className="metrics-card" aria-labelledby="au-types">
          <div className="metrics-card-head"><div><h2 id="au-types">P50 và P90 theo loại block</h2><p className="metrics-meta">Xếp theo P50, chậm nhất ở trên.</p></div></div>
          {eventsError ? <ErrorNotice message={eventsError} onRetry={() => void loadEvents()} />
            : events === null ? <p className="au-muted" role="status">Đang tính từ sự kiện gốc…</p>
              : types.length === 0 ? <p className="au-muted">Không có marker nào ghi kèm loại block.</p>
                : <>
                  {cut && <p className="notice">Lần chạy này quá dài nên chỉ tính trên {numText(events.length)} sự kiện đầu tiên. Số ở đây có thể khác bảng trên.</p>}
                  <TypeBreakdown types={types} />
                </>}
        </section>}

        <section className="metrics-card" aria-labelledby="au-iters">
          <div className="metrics-card-head"><h2 id="au-iters">Các vòng chạy</h2></div>
          {iterations.length ? <IterationTable iterations={iterations} /> : <p className="au-muted">Không có vòng chạy nào: file này được ghi bằng momo-perf record.</p>}
        </section>
      </div>
    </main>
  )
}

function Fact({ label, value, title }: { label: string, value: string, title?: string }) {
  return <div><dt>{label}</dt><dd title={title}>{value}</dd></div>
}

function MarkerTable({ stats }: { stats: MarkerStats[] }) {
  return (
    <div className="metrics-table-wrap">
      <table className="metrics-table">
        <thead><tr><th>Marker</th><th className="num">Số mẫu</th><th className="num">P50</th><th className="num">P90</th><th className="num">Nhỏ nhất</th><th className="num">Lớn nhất</th><th className="num">Trung bình</th><th className="num">CV</th></tr></thead>
        <tbody>
          {stats.map(item => (
            <tr key={`${item.pkg}|${item.name}`}>
              <td><span className="metrics-series-name">{item.name}</span><div className="metrics-series-sub">{pkgLabel(item.pkg)}</div></td>
              <td className="num">{item.n}{item.n < FEW_SAMPLES && <div className="metrics-series-sub">ít mẫu</div>}</td>
              <td className="num">{msText(item.p50)}</td><td className="num">{msText(item.p90)}</td>
              <td className="num">{msText(item.min)}</td><td className="num">{msText(item.max)}</td>
              <td className="num">{msText(item.mean)}</td><td className="num">{numText(item.cvPct)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function TypeBreakdown({ types }: { types: TypeStats[] }) {
  return <>{[...new Set(types.map(item => item.name))].map(name => {
    const rows = types.filter(item => item.name === name)
    const top = Math.max(...rows.map(item => item.p90)) || 1
    return (
      <div key={name} className="au-types">
        <h3>{name}</h3>
        <ul>
          {rows.map(row => (
            <li key={row.type}>
              <code>{row.type}</code>
              <span className="au-bars" aria-hidden="true">
                <span className="is-p90" style={{ width: `${(row.p90 / top) * 100}%` }} /><span className="is-p50" style={{ width: `${(row.p50 / top) * 100}%` }} />
              </span>
              <span className="au-type-values"><span>P50 <strong>{msText(row.p50)}</strong></span><span>P90 <strong>{msText(row.p90)}</strong></span><span className="metrics-muted">{row.n} mẫu</span></span>
            </li>
          ))}
        </ul>
      </div>
    )
  })}</>
}

function IterationTable({ iterations }: { iterations: Iteration[] }) {
  return (
    <div className="metrics-table-wrap">
      <table className="metrics-table">
        <thead><tr><th>Case</th><th className="num">Vòng</th><th>Kết quả</th><th className="num">Thời gian cả vòng</th><th>Lỗi</th></tr></thead>
        <tbody>
          {iterations.map((item, index) => (
            <tr key={`${item.case}|${item.iter}|${index}`} className={item.ok ? undefined : 'is-failed'}>
              <td>{item.case}</td>
              {/* iter 0: the setup steps failed and the case was skipped */}
              <td className="num">{item.iter === 0 ? 'Chuẩn bị' : item.iter}</td>
              <td><span className={`tag ${item.ok ? 'tag-success' : 'tag-danger'}`}>{item.ok ? 'Đạt' : 'Lỗi'}</span></td>
              <td className="num">{item.wallMs == null ? '—' : `${numText(item.wallMs / 1000)} giây`}</td>
              <td className="au-error-text">{item.error || (item.ok ? '' : 'Không có mô tả lỗi')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
