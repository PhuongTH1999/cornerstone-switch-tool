import { Link } from 'react-router-dom'
import type { RunSummary } from '../../lib/automation/client'
import { appText, deviceText, osText, personText, pkgLabel, runTitle, timeText } from '../../lib/automation/format'
import { StatusTag } from './parts'

export default function RunsTable({ runs, linkState }: { runs: RunSummary[], linkState?: unknown }) {
  return (
    <div className="metrics-table-wrap">
      <table className="metrics-table">
        <thead><tr><th>Lần chạy</th><th>Trạng thái</th><th>Package</th><th>Máy</th><th>App</th><th className="num">Vòng đạt</th><th>Người gửi</th><th>Lúc</th></tr></thead>
        <tbody>
          {runs.map(run => (
            <tr key={run.id}>
              <td className="au-run-name">
                <Link to={`/automation/runs/${encodeURIComponent(run.id)}`} state={linkState}>{runTitle(run)}</Link>
                {run.cases.length > 0 && <div className="metrics-series-sub">{run.cases.join(', ')}</div>}
              </td>
              <td><StatusTag status={run.status} /></td>
              <td>{run.pkgs.map(pkgLabel).join(', ') || '—'}</td>
              <td>{deviceText(run)}<div className="metrics-series-sub">{osText(run)}</div></td>
              <td>{appText(run)}</td>
              <td className={`num${run.iterOk < run.iterTotal ? ' au-bad' : ''}`}>{run.iterTotal ? `${run.iterOk}/${run.iterTotal}` : '—'}</td>
              <td>{personText(run)}</td>
              <td>{timeText(run.startedAt ?? run.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
