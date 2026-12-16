import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { BackToModule, ErrorNotice, RunFilters } from '../../components/automation/parts'
import { useRunFilters } from '../../components/automation/useRunFilters'
import LineChart, { type ChartSeries } from '../../components/metrics/LineChart'
import { FEW_SAMPLES, PLAT_LABEL, deviceText, msText, numText, pkgLabel, timeText } from '../../lib/automation/format'
import { defaultMarker, latestByMarker, trendLines, type LatestRow } from '../../lib/automation/stats'
import { guideLink } from '../../lib/automation/setupGuide'
import { automationApi, type RunSummary } from '../../lib/automationApi'
import '../../styles/metrics.scss'
import '../../styles/automation.scss'

/** Runs on the chart. Only finished runs carry stats in the list, so a half-sent run never bends the trend. */
const TREND_RUNS = 20

export default function AutomationHomePage() {
  const { values, set, params, search, state } = useRunFilters()
  const { pkg, plat, case: caseId } = values
  const [runs, setRuns] = useState<RunSummary[] | null>(null)
  const [error, setError] = useState('')
  const request = useRef(0)

  const load = useCallback(async () => {
    const id = ++request.current
    setRuns(null); setError('')
    try {
      const result = await automationApi.runs({ pkg, plat, case: caseId, limit: TREND_RUNS, stats: 1 })
      if (id === request.current) setRuns(result.runs)
    } catch (e) {
      if (id === request.current) setError((e as Error).message)
    }
  }, [pkg, plat, caseId])

  useEffect(() => { void load(); return () => { request.current++ } }, [load])

  const measured = useMemo(() => (runs ?? []).filter(run => run.stats?.length), [runs])
  const rows = useMemo(() => latestByMarker(measured, pkg), [measured, pkg])
  const markers = useMemo(() => [...new Set(rows.map(row => row.name))], [rows])
  const wanted = params.get('marker') ?? ''
  const marker = markers.includes(wanted) ? wanted : defaultMarker(markers)
  const series = useMemo<ChartSeries[]>(() => trendLines(measured, marker, pkg).map((line, slot) => {
    const label = `${line.stat.toUpperCase()}${line.plat ? ` ${PLAT_LABEL[line.plat]}` : ''}`
    return { id: `${line.plat}-${line.stat}`, label, slot, points: line.points }
  }), [measured, marker, pkg])
  const latest = runs?.[0]
  const current = rows.filter(row => row.name === marker)

  return (
    <main className="page au-page metrics">
      <BackToModule />
      <header className="au-head">
        <div>
          <h1 className="page-title">Benchmark</h1>
          <p className="page-lead">Thời gian mở và vẽ màn hình trên máy thật, đo bằng momo-perf. P50: một nửa số lần nhanh hơn mức này. P90: 9 trên 10 lần nhanh hơn mức này.</p>
        </div>
        <RunFilters values={values} pkgs={(runs ?? []).flatMap(run => run.pkgs)} cases={(runs ?? []).flatMap(run => run.cases)} onChange={patch => set({ ...patch, ...(patch.pkg !== undefined ? { marker: undefined } : {}) })} />
      </header>

      {error && <ErrorNotice message={error} onRetry={() => void load()} />}
      {runs === null ? !error && <p className="au-muted" role="status">Đang tải số liệu…</p> : !latest ? (
        <div className="metrics-drop">
          <p className="metrics-drop-title">Chưa có kết quả nào{pkg || plat || caseId ? ' khớp bộ lọc' : ''}</p>
          <p className="metrics-drop-sub">Chạy momo-perf trên máy test rồi gửi kết quả, số liệu sẽ hiện ở đây.</p>
          <div className="au-actions">
            <Link to="/automation/upload" className="btn btn-primary">Gửi kết quả</Link>
            <Link to={guideLink(plat)} className="btn btn-outline">Xem hướng dẫn</Link>
          </div>
        </div>
      ) : <>
        <div className="au-kpis">
          <Link className="panel au-kpi is-link" to={`/automation/runs/${encodeURIComponent(latest.id)}`} state={state}>
            <span>Lần chạy gần nhất</span><strong className="is-text">{timeText(latest.startedAt ?? latest.createdAt)}</strong><small>{deviceText(latest)}</small>
          </Link>
          <div className="panel au-kpi">
            <span>Vòng đạt, lần gần nhất</span>
            <strong className={latest.iterOk < latest.iterTotal ? 'au-bad' : undefined}>{latest.iterTotal ? `${latest.iterOk}/${latest.iterTotal}` : '—'}</strong>
            <small>{latest.iterTotal ? `${latest.iterTotal - latest.iterOk} vòng lỗi` : 'File ghi tay, không có vòng chạy'}</small>
          </div>
          {current.map(row => (
            <div key={row.key} className="panel au-kpi">
              <span>P50{row.plat ? ` ${PLAT_LABEL[row.plat]}` : ''}</span><strong>{msText(row.stats.p50)}</strong>
              <small>P90 {msText(row.stats.p90)} · {row.stats.n} mẫu</small>
            </div>
          ))}
        </div>

        {marker ? <>
          <section className="metrics-card" aria-labelledby="au-trend">
            <div className="metrics-card-head">
              <div>
                <h2 id="au-trend">Xu hướng qua các lần chạy</h2>
                <p className="metrics-meta">{measured.length} lần chạy đã xong gần nhất. Máy khác nhau cho số khác nhau, nên chỉ so khi cùng máy.</p>
              </div>
              <label className="au-marker">Marker
                <select value={marker} onChange={event => set({ marker: event.target.value })}>
                  {markers.map(name => <option key={name} value={name}>{name}</option>)}
                </select>
              </label>
            </div>
            <LineChart series={series} unit="ms" ariaLabel={`P50 và P90 của ${marker}`} height={280} connectGaps />
          </section>
          <section className="metrics-card" aria-labelledby="au-latest">
            <div className="metrics-card-head"><h2 id="au-latest">Số mới nhất theo marker</h2><Link to={`/automation/runs${search}`} state={state}>Xem tất cả lần chạy</Link></div>
            <LatestTable rows={rows} marker={marker} linkState={state} onPick={name => set({ marker: name })} />
          </section>
        </> : <p className="metrics-chart-empty">Các lần chạy này chưa xong hoặc chưa có marker nào đo được.</p>}
      </>}
    </main>
  )
}

function LatestTable({ rows, marker, linkState, onPick }: { rows: LatestRow[], marker: string, linkState: unknown, onPick: (name: string) => void }) {
  return (
    <div className="metrics-table-wrap">
      <table className="metrics-table">
        <thead><tr><th>Marker</th><th>Nền tảng</th><th className="num">P50</th><th className="num">P90</th><th className="num">P50 so với lần trước</th><th className="num">Số mẫu</th><th>Lần chạy</th></tr></thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.key} className={row.name === marker ? 'is-on' : undefined}>
              <td><button type="button" className="metrics-sort metrics-series-name" aria-pressed={row.name === marker} onClick={() => onPick(row.name)}>{row.name}</button><div className="metrics-series-sub">{pkgLabel(row.pkg)}</div></td>
              <td>{row.plat ? PLAT_LABEL[row.plat] : '—'}</td>
              <td className="num">{msText(row.stats.p50)}</td>
              <td className="num">{msText(row.stats.p90)}</td>
              <td className="num">{change(row)}</td>
              <td className="num">{row.stats.n}{row.stats.n < FEW_SAMPLES && <div className="metrics-series-sub">ít mẫu</div>}</td>
              <td><Link to={`/automation/runs/${encodeURIComponent(row.run.id)}`} state={linkState}>{deviceText(row.run)}</Link><div className="metrics-series-sub">{timeText(row.run.startedAt ?? row.run.createdAt)}</div></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** No red or green: the previous run may be another device, so a change is not a verdict. */
function change(row: LatestRow): string {
  if (!row.previous) return '—'
  const diff = row.stats.p50 - row.previous.p50
  return `${diff > 0 ? '+' : ''}${numText(diff)} ms`
}
