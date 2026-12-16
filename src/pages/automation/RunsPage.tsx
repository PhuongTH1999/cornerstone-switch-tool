import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { BackToModule, ErrorNotice, RunFilters } from '../../components/automation/parts'
import RunsTable from '../../components/automation/RunsTable'
import { useRunFilters } from '../../components/automation/useRunFilters'
import { guideLink } from '../../lib/automation/setupGuide'
import { automationApi, type RunSummary } from '../../lib/automationApi'
import '../../styles/metrics.scss'
import '../../styles/automation.scss'

export default function RunsPage() {
  const { values, set, state } = useRunFilters()
  const { pkg, plat, case: caseId } = values
  const [runs, setRuns] = useState<RunSummary[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(0)

  const load = useCallback(async (before?: string) => {
    const id = ++request.current
    setBusy(true); setError('')
    if (!before) { setRuns(null); setNext(null) }
    try {
      const result = await automationApi.runs({ pkg, plat, case: caseId, limit: 50, before })
      if (id !== request.current) return
      setRuns(current => (before ? [...(current ?? []), ...result.runs] : result.runs))
      setNext(result.next ?? null)
    } catch (e) {
      if (id === request.current) setError((e as Error).message)
    } finally {
      if (id === request.current) setBusy(false)
    }
  }, [pkg, plat, caseId])

  useEffect(() => { void load(); return () => { request.current++ } }, [load])

  return (
    <main className="page au-page metrics">
      <BackToModule />
      <header className="au-head">
        <div>
          <h1 className="page-title">Lần chạy</h1>
          <p className="page-lead">Mọi lần chạy benchmark đã gửi lên, mới nhất ở trên.</p>
        </div>
        <RunFilters values={values} pkgs={(runs ?? []).flatMap(run => run.pkgs)} cases={(runs ?? []).flatMap(run => run.cases)} onChange={set} />
      </header>
      {error && <ErrorNotice message={error} onRetry={() => void load(runs?.length ? next ?? undefined : undefined)} />}
      {runs === null ? !error && <p className="au-muted" role="status">Đang tải…</p>
        : runs.length === 0 ? <p className="metrics-chart-empty">Chưa có lần chạy nào khớp bộ lọc.</p>
          : <section className="metrics-card au-runs" aria-label="Danh sách lần chạy"><RunsTable runs={runs} linkState={state} /></section>}
      {runs?.length === 0 && <p className="au-muted"><Link to="/automation/upload">Gửi kết quả</Link> hoặc <Link to={guideLink(plat)}>xem hướng dẫn nối máy và đo</Link></p>}
      {next && runs && <button type="button" className="btn btn-outline au-more" onClick={() => void load(next)} disabled={busy}>{busy ? 'Đang tải…' : 'Xem thêm'}</button>}
    </main>
  )
}
