import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useFeedbackLog, type LoadedLog } from '../../context/FeedbackLogContext'
import { LogDropzone, LogFileBar, MaskedText } from '../../components/miniapp/LogImport'
import JsonTree from '../../components/miniapp/JsonTree'
import { fmt } from '../../lib/feedbackLog/analyze'
import type { CnsCall, CnsFlow, CnsResult } from '../../lib/feedbackLog/cornerstone'
import { logLink } from './FeedbackLogPage'
import '../../styles/miniapp.scss'

const RESULT: Record<CnsResult, { label: string, cls: string }> = {
  success: { label: 'Thành công', cls: 'tag-success' },
  error: { label: 'Lỗi', cls: 'tag-danger' },
  unknown: { label: 'Không có log', cls: '' },
}

export default function CnsLogPage() {
  const { log } = useFeedbackLog()
  return (
    <main className="page fl-page">
      <header className="page-header">
        <h1 className="page-title">Cornerstone trong log feedback</h1>
        <p className="page-lead">Service nào gắn Cornerstone, bao nhiêu refID và blockID, block tải mất bao lâu, lỗi ở đâu. Đọc từ file log người dùng gửi kèm góp ý.</p>
      </header>
      {log ? <><LogFileBar /><CnsReportView log={log} /></> : <LogDropzone />}
    </main>
  )
}

function CnsReportView({ log }: { log: LoadedLog }) {
  const r = log.cns
  if (!r.calls.length) {
    return <p className="notice">Log này không có request Cornerstone (<code>cornerstone-portal-app/v1/app</code>, <code>cornerstone-portal-api/v1/home</code>) và không có dòng <code>miniapp-cnssdk-logger</code>.</p>
  }
  const appBlocks = r.blockIds.length
  const noBlockHome = r.calls.some(c => c.flow === 'home')
  return (
    <div className="fl-stack">
      <section className="panel fl-kpis" aria-label="Tóm tắt">
        <Kpi value={r.services.length} label="service gắn Cornerstone" note={r.services.join(', ')} />
        <Kpi value={r.refIds.length} label="refID" note={r.refIds.join(', ')} />
        <Kpi value={appBlocks} label="blockID" note={noBlockHome ? 'Home trả cả trang, không có blockId' : ''} />
        <Kpi value={r.requestCount} label="request Cornerstone" note={`${r.homeRequests} /home · ${r.appRequests} /app`} />
        <Kpi value={r.results.error} label="phản hồi lỗi" note={`${r.results.success} thành công · ${r.results.unknown} không có log`} tone={r.results.error ? 'danger' : undefined} />
        <Kpi value={r.packages.length} label="package version" note={r.packages.join(', ')} tone={r.packages.length > 1 ? 'warning' : undefined} />
      </section>

      <div className="fl-columns fl-columns-wide">
        <Waterfall calls={r.calls} />
        <section className="panel" aria-labelledby="ins-h">
          <h2 id="ins-h" className="fl-h2">Đáng chú ý</h2>
          {r.insights.length ? (
            <ul className="fl-insights">
              {r.insights.map((ins, i) => <li key={i} className={`ins-${ins.level}`}><strong>{ins.title}</strong> {ins.text}</li>)}
            </ul>
          ) : <p className="fl-muted">Không có gì bất thường.</p>}
        </section>
      </div>

      <CallDetail log={log} />

      <section className="panel fl-flush" aria-labelledby="svc-h">
        <div className="fl-panel-head">
          <h2 id="svc-h" className="fl-h2">Service, refID, blockID</h2>
          <span className="fl-muted">Mỗi dòng là một blockID; Home không có blockId vì API trả cả trang</span>
        </div>
        <div className="fl-table-wrap">
          <table className="fl-table">
            <thead>
              <tr>
                <th scope="col">Service</th><th scope="col">API</th><th scope="col">refID</th><th scope="col">blockID</th><th scope="col">Package</th>
                <th scope="col" className="num">Lần gọi</th><th scope="col">Kết quả</th><th scope="col" className="num">Gắn → phản hồi</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((row, i) => {
                const result: CnsResult = row.error ? 'error' : row.success ? 'success' : 'unknown'
                return (
                  <tr key={i}>
                    <th scope="row">{row.service}</th>
                    <td><code>/{row.flow}</code></td>
                    <td><code>{row.refId}</code></td>
                    <td><code>{row.blockId || '—'}</code></td>
                    <td><code>{row.packages.join(', ') || '—'}</code></td>
                    <td className="num">{row.calls}</td>
                    <td><span className={`tag ${RESULT[result].cls}`}>{row.error && row.success ? `Lỗi ${row.error}/${row.calls}` : RESULT[result].label}</span></td>
                    <td className="num">{row.timesMs.length ? row.timesMs.map(fmt.ms).join(' · ') : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="fl-note">Không có log: có request nhưng không có dòng View Response (màn hình không ghi log SDK), nên chưa biết kết quả và thời gian.</p>
      </section>
    </div>
  )
}

function Kpi({ value, label, note, tone }: { value: number, label: string, note?: string, tone?: 'danger' | 'warning' }) {
  return (
    <div className="fl-kpi">
      <strong className={tone ? `is-${tone}` : ''}>{value}</strong>
      <span>{label}</span>
      {note && <span className="fl-muted" title={note}>{note}</span>}
    </div>
  )
}

const SCALE_MS = 1000

function Waterfall({ calls }: { calls: CnsCall[] }) {
  const rows = [...calls].sort((a, b) => (a.totalMs ?? Infinity) - (b.totalMs ?? Infinity) || a.start - b.start)
  const w = (ms: number) => `${Math.min(ms / SCALE_MS, 1) * 100}%`
  const slow = rows.filter(c => (c.totalMs ?? 0) > SCALE_MS).length
  const timed = rows.filter(c => c.totalMs !== undefined)
  const title = timed.length
    ? `${timed.length} block có thời gian${slow ? `, ${slow} block vượt 1 giây` : ', đều dưới 1 giây'}`
    : 'Chưa block nào có đủ mốc để đo thời gian'
  return (
    <section className="panel" aria-labelledby="wf-h">
      <h2 id="wf-h" className="fl-h2">{title}</h2>
      <div className="fl-legend">
        <span><i className="wf-wait" />Gắn block → gọi API</span>
        <span><i className="wf-api" />API → có phản hồi</span>
        <span><i className="wf-error" />Phản hồi lỗi</span>
        <span><i className="wf-unknown" />Không có log phản hồi</span>
      </div>
      <div className="fl-wf-axis"><span>Block · lúc</span><span className="fl-wf-scale"><span>0</span><span>250 ms</span><span>500 ms</span><span>750 ms</span><span>1 s</span></span><span className="num">Tổng</span></div>
      <ul className="fl-wf">
        {rows.map(c => {
          const err = c.result === 'error'
          const total = c.totalMs
          return (
            <li key={c.id}>
              <span className="fl-wf-name">
                <code title={c.blockId || c.refId}>{c.blockId || `${c.refId} ${c.flow === 'home' ? '(cả trang)' : '(không blockId)'}`}</code>
                <span className="fl-muted">{c.service} · {c.startClock.slice(0, 8)}</span>
              </span>
              <span className="fl-wf-track">
                {total === undefined ? <span className="wf-unknown" style={{ left: 0, width: '100%' }} />
                  : c.waitMs !== undefined && c.apiMs !== undefined ? (
                    <>
                      <span className="wf-wait" style={{ left: 0, width: w(c.waitMs) }} />
                      <span className={err ? 'wf-error' : 'wf-api'} style={{ left: w(c.waitMs), width: w(c.apiMs) }} />
                    </>
                  ) : <span className={err ? 'wf-error' : 'wf-api'} style={{ left: 0, width: w(total) }} />}
                {total !== undefined && total > SCALE_MS && <span className="wf-overflow" />}
              </span>
              <span className={`num fl-wf-total${err ? ' is-danger' : total !== undefined && total > SCALE_MS ? ' is-warning' : ''}`}>{total === undefined ? 'không rõ' : fmt.ms(total)}</span>
            </li>
          )
        })}
      </ul>
      <p className="fl-note">Mốc "gắn block" là dòng <code>package_version_metric</code> đầu tiên; mốc phản hồi là <code>View Success/Error Response</code>. Log không có trường thời lượng nên thời gian được ghép từ các mốc này. Thanh có vạch ở cuối là vượt 1 giây.</p>
    </section>
  )
}

function CallDetail({ log }: { log: LoadedLog }) {
  const { calls, headers } = log.cns
  const entries = log.parsed.entries
  const flows: Array<{ id: CnsFlow, label: string, path: string }> = [
    { id: 'app', label: 'Mini app', path: 'cornerstone-portal-app/v1/app' },
    { id: 'home', label: 'Home', path: 'cornerstone-portal-api/v1/home' },
  ]
  const [flow, setFlow] = useState<CnsFlow>(calls.some(c => c.flow === 'app') ? 'app' : 'home')
  const list = calls.filter(c => c.flow === flow)
  const [selectedId, setSelectedId] = useState<string>('')
  const current = list.find(c => c.id === selectedId) ?? list[0]

  return (
    <section className="panel fl-flush" aria-labelledby="flow-h">
      <div className="fl-panel-head">
        <h2 id="flow-h" className="fl-h2">Log chi tiết theo API</h2>
        <span className="fl-muted">Bấm một request để xem các dòng log liên quan, body và header</span>
      </div>
      <div className="tabs fl-flow-tabs" role="tablist" aria-label="Luồng API">
        {flows.map(f => {
          const n = calls.filter(c => c.flow === f.id)
          const requests = n.filter(c => c.requestEntry !== undefined).length
          return (
            <button key={f.id} type="button" role="tab" aria-selected={flow === f.id} className={flow === f.id ? 'active' : ''} onClick={() => setFlow(f.id)}>
              <span>{f.label} · {requests} request{n.length !== requests ? `, ${n.length - requests} block chỉ có phản hồi` : ''}</span>
              <code>{f.path}</code>
            </button>
          )
        })}
      </div>
      <p className="fl-muted fl-flow-desc">
        {flow === 'app'
          ? 'Mini app gọi theo refID và blockID, mỗi block một request. SDK trong mini app ghi thêm package_version_metric và View Response, nên đo được thời gian.'
          : 'Home gọi một lần cho cả trang theo ref_id HomeScreen, không có blockId. Home không ghi View Response.'}
      </p>
      {!list.length ? <p className="fl-empty">Không có request nào ở luồng này.</p> : (
        <div className="fl-calls">
          <div className="fl-call-list" role="listbox" aria-label="Request">
            {list.map(c => (
              <button key={c.id} type="button" role="option" aria-selected={c.id === current?.id} className="fl-call" onClick={() => setSelectedId(c.id)}>
                <span className="fl-call-time">{c.startClock.slice(0, 8)}</span>
                <span className="fl-call-name"><strong>{c.service}</strong><code>{c.refId}{c.blockId ? ` / ${c.blockId}` : ''}</code></span>
                <span className="fl-call-res">
                  <span className={`tag ${RESULT[c.result].cls}`}>{RESULT[c.result].label}</span>
                  <span className={c.result === 'error' ? 'is-danger' : ''}>{c.totalMs !== undefined ? fmt.ms(c.totalMs) : c.screen ? `+${fmt.ms(c.screen.toRequestMs)}` : '—'}</span>
                </span>
              </button>
            ))}
          </div>
          {current && (
            <div className="fl-call-detail">
              <h3>{current.requestEntry !== undefined ? `POST /${current.flow}` : 'Không thấy request'} · {current.blockId || current.refId}</h3>
              <div className="fl-call-meta">
                {[['refID', current.refId], ['package', current.packageVersion], ['variant', current.variant], ['requestId', current.requestId], ['appId', current.appId]]
                  .filter(([, v]) => v).map(([k, v]) => <span key={k}>{k} <code>{v}</code></span>)}
              </div>
              <h4>Dòng log liên quan</h4>
              <ol className="fl-related">
                {current.entryIndexes.map(i => {
                  const e = entries[i]
                  const t0 = current.mountTime ?? current.requestTime ?? e.time
                  const d = e.time - t0
                  const isErr = /Error Response/.test(e.message)
                  return (
                    <li key={i} className={isErr ? 'is-error' : ''}>
                      <span className="fl-line-time">{e.clock}</span>
                      <span className="fl-rel-d">{d >= 0 ? '+' : '−'}{Math.abs(d)}</span>
                      <span className="tag">{e.kind === 'http' ? 'HTTP' : e.kind === 'screen' ? 'Màn hình' : 'SDK'}</span>
                      <Link to={logLink(i)} className="fl-rel-msg">{e.http ? `${e.http.method} ${e.http.path} · exception: ${e.http.exception || '—'}` : e.message.replace(/^\[\d+\]\[miniapp-cnssdk-logger\]\[\w+\]\s*/, '').slice(0, 240)}</Link>
                    </li>
                  )
                })}
              </ol>
              {current.note && <p className="notice fl-call-note">{current.note}</p>}
              <h4>Request body</h4>
              {current.body ? <div className="fl-code"><JsonTree key={current.id} value={current.body} /></div> : <p className="fl-muted">Không có dòng request trong log.</p>}
              {headers.length > 0 && (
                <>
                  <h4>Header (của request Cornerstone đầu tiên)</h4>
                  <dl className="fl-headers">
                    {headers.map(h => <div key={h.key}><dt>{h.key}</dt><dd className={h.masked ? 'is-masked' : ''}><MaskedText text={h.value} /></dd></div>)}
                  </dl>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
