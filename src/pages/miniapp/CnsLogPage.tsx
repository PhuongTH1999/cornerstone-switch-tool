import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useFeedbackLog, type LoadedLog } from '../../context/FeedbackLogContext'
import { FILE_IMPORT, LogFileBar, MaskedText, NoLog } from '../../components/miniapp/LogImport'
import JsonTree from '../../components/miniapp/JsonTree'
import { fmt } from '../../lib/feedbackLog/analyze'
import { cnsLineRole, cnsSelfLog, sdkSummary, type CnsCall, type CnsFlow, type CnsMountState, type CnsResult, type CnsSegmentKind } from '../../lib/feedbackLog/cornerstone'
import { extractPayload } from '../../lib/feedbackLog/parse'
import { logLink } from './FeedbackLogPage'
import '../../styles/miniapp.scss'

const RESULT: Record<CnsResult, { label: string, cls: string }> = {
  success: { label: 'Thành công', cls: 'tag-success' },
  error: { label: 'Lỗi', cls: 'tag-danger' },
  unknown: { label: 'Không có log', cls: '' },
}

export default function CnsLogPage() {
  const { log } = useFeedbackLog()
  const { hash } = useLocation()
  // "Mở log mẫu" in Quét log lands on the mount table (#mount-h)
  useEffect(() => {
    if (!log || !hash) return
    const target = document.getElementById(hash.slice(1))
    ;(target?.closest('section') ?? target)?.scrollIntoView({ block: 'start' })
  }, [log, hash])
  return (
    <main className="page fl-page">
      {!log && FILE_IMPORT && (
        <header className="page-header">
          <h1 className="page-title">Cornerstone trong log feedback</h1>
          <p className="page-lead">Service nào gắn Cornerstone, bao nhiêu refID và blockID, block tải mất bao lâu, lỗi ở đâu. Đọc từ file log người dùng gửi kèm góp ý.</p>
        </header>
      )}
      {log && <h1 className="sr-only">Cornerstone trong log feedback</h1>}
      {log ? <><LogFileBar /><CnsReportView log={log} /></> : <NoLog />}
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

      <MountGroups log={log} />

      <CallDetail log={log} />

      <SdkLogs log={log} />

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

const SEGMENT: Record<CnsSegmentKind, { label: string, cls: string }> = {
  prep: { label: 'Chuẩn bị: init hoặc gắn block → gửi request', cls: 'wf-wait' },
  network: { label: 'Mạng: gửi → nhận response', cls: 'wf-api' },
  process: { label: 'Xử lý: nhận → parse xong / block hiện', cls: 'wf-process' },
  unsplit: { label: 'Gắn block → nhận response (log không có mốc gửi)', cls: 'wf-unsplit' },
}
const STEPS = [1000, 2000, 5000, 10000, 30000]
/** Rows shown before "Xem tất cả"; a list only a few rows longer shows whole */
const WF_FIRST = 10
const WF_SLACK = 3

function Waterfall({ calls }: { calls: CnsCall[] }) {
  const [all, setAll] = useState(false)
  // Only calls the log can time; the slowest first, since those are the ones worth reading
  const timed = calls.filter(c => c.totalMs !== undefined && c.segments.length)
    .sort((a, b) => b.totalMs! - a.totalMs! || a.start - b.start)
  const hidden = calls.length - timed.length
  if (!timed.length) return null
  const folds = timed.length > WF_FIRST + WF_SLACK
  const rows = all || !folds ? timed : timed.slice(0, WF_FIRST)
  // Scale fits most calls; the slowest ones get an overflow mark
  const sorted = timed.map(c => c.totalMs!).sort((a, b) => a - b)
  const p80 = sorted[Math.floor(sorted.length * 0.8)] ?? 0
  const scale = STEPS.find(s => s >= p80) ?? STEPS[STEPS.length - 1]
  const pct = (ms: number) => Math.min(ms / scale, 1) * 100
  // A segment stops at the end of the scale, so a long one never runs past the track
  const place = (offset: number, ms: number) => ({ left: `${pct(offset)}%`, width: `${pct(offset + ms) - pct(offset)}%` })
  const slow = timed.filter(c => c.totalMs! > 1000).length
  const used = new Set(timed.flatMap(c => c.segments.map(g => g.kind)))
  const title = `${timed.length} lần gọi có thời gian${slow ? `, ${slow} lần vượt 1 giây` : ', đều dưới 1 giây'}`
  return (
    <section className="panel" aria-labelledby="wf-h">
      <h2 id="wf-h" className="fl-h2">{title}</h2>
      <div className="fl-legend">
        {(Object.keys(SEGMENT) as CnsSegmentKind[]).filter(k => used.has(k)).map(k => <span key={k}><i className={SEGMENT[k].cls} />{SEGMENT[k].label}</span>)}
        <span><i className="wf-error" />Lỗi</span>
      </div>
      <div className="fl-wf-axis"><span>Block · lúc</span><span className="fl-wf-scale">{[0, 0.25, 0.5, 0.75, 1].map(f => <span key={f}>{f ? fmt.ms(scale * f) : '0'}</span>)}</span><span className="num">Tổng</span></div>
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
                {c.segments.map((g, i) => (
                  <span key={i} title={`${SEGMENT[g.kind].label}: ${fmt.ms(g.ms)}`} className={err && (g.kind === 'network' || g.kind === 'unsplit') ? 'wf-error' : SEGMENT[g.kind].cls}
                    style={place(g.offset, g.ms)} />
                ))}
                {total! > scale && <span className="wf-overflow" />}
              </span>
              <span className={`num fl-wf-total${err ? ' is-danger' : total! > 1000 ? ' is-warning' : ''}`}>{fmt.ms(total!)}</span>
            </li>
          )
        })}
      </ul>
      {folds && (
        <button type="button" className="btn btn-outline btn-sm fl-wf-more" aria-expanded={all} onClick={() => setAll(a => !a)}>
          {all ? 'Thu gọn' : `Xem tất cả ${timed.length} lần gọi (còn ${timed.length - WF_FIRST})`}
        </button>
      )}
      <p className="fl-note">{hidden > 0 && <>Ẩn {hidden} lần gọi log không đủ mốc để đo. </>}Xếp chậm nhất lên đầu. Mốc gửi là dòng ký request (<code>MMS sign request</code>). Dòng <code>[Module: HTTP]</code> được ghi khi đã có response, nên là mốc nhận. Mốc xong là <code>cornerstone::parsedData</code> hoặc <code>View Success/Error Response</code>. Log không có trường thời lượng; thời gian ghép từ các mốc này. Thanh có vạch ở cuối là vượt thang {fmt.ms(scale)}.</p>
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
        <span className="fl-muted">Bấm một request để xem request, response, các mốc thời gian và dòng log liên quan</span>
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
          ? 'Mini app gọi theo refID và blockID, mỗi block một request. Tùy bản app, log có thêm package_version_metric, View Response (SDK trong mini app) và cornerstone::init / parsedData (SDK Cornerstone tự ghi).'
          : 'Home gọi một lần cho cả trang theo ref_id HomeScreen, không có blockId. Response chỉ xem được khi log có dòng cornerstone::parsedData.'}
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
                  <span className={c.result === 'error' ? 'is-danger' : ''}>{c.totalMs !== undefined ? fmt.ms(c.totalMs) : '—'}</span>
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
              {(current.segments.length > 0 || current.backend) && (
                <div className="fl-timing">
                  {current.segments.map((g, i) => <span key={i}><i className={SEGMENT[g.kind].cls} />{SEGMENT[g.kind].label.split(':')[0]} <strong>{fmt.ms(g.ms)}</strong></span>)}
                  {current.totalMs !== undefined && <span>Tổng <strong>{fmt.ms(current.totalMs)}</strong></span>}
                  {current.backend && <span title="MoMoTracker ops_receive_be">Backend <strong className={current.result === 'error' ? 'is-danger' : ''}>{current.backend.status || '—'} · error_code {current.backend.errorCode || '—'}{current.backend.durationMs !== undefined ? ` · ${fmt.ms(current.backend.durationMs)}` : ''}</strong></span>}
                </div>
              )}
              <h4>Dòng log liên quan</h4>
              <ol className="fl-related">
                {current.entryIndexes.map(i => {
                  const e = entries[i]
                  const d = e.time - current.start
                  const role = cnsLineRole(e)
                  const text = e.http ? `${e.http.method} ${e.http.path} · exception: ${e.http.exception || '—'} (ghi khi đã có response)`
                    : /^cornerstone::/.test(e.message) ? `${/^cornerstone::\w+/.exec(e.message)![0]} · ${sdkSummary(e)}`
                      : e.message.replace(/^\[\d+\]\[miniapp-cnssdk-logger\]\[\w+\]\s*/, '').replace(/^\[MMS\]: MMSecurityRequestBodyDecorator >> process >> /, '').slice(0, 240)
                  return (
                    <li key={i} className={role?.tone === 'error' ? 'is-error' : ''}>
                      <span className="fl-line-time">{e.clock}</span>
                      <span className="fl-rel-d">{d >= 0 ? '+' : '−'}{Math.abs(d)}</span>
                      <span className={`tag cns-${role?.tone ?? 'sdk'}`}>{role?.label ?? 'Log'}</span>
                      <Link to={logLink(i)} className="fl-rel-msg">{text}</Link>
                    </li>
                  )
                })}
              </ol>
              {current.note && <p className="notice fl-call-note">{current.note}</p>}
              <div className="fl-reqres">
                <div>
                  <h4><span className="tag cns-req">Request</span> body</h4>
                  {current.body ? <div className="fl-code"><JsonTree key={`q${current.id}`} value={current.body} /></div> : <p className="fl-muted">Không có dòng request trong log.</p>}
                </div>
                <div>
                  <h4><span className="tag cns-res">Response</span> cornerstone::parsedData{current.responseEntry !== undefined && <> · <Link to={logLink(current.responseEntry)}>mở dòng log</Link></>}</h4>
                  {current.response ? <div className="fl-code"><JsonTree key={`r${current.id}`} value={current.response} openDepth={2} /></div> : (
                    <p className="notice fl-noresp">
                      Log không có nội dung response của request này. Dòng <code>cornerstone::parsedData</code> chỉ thấy trong log từ app 5.19.0{current.appVersion ? <>; request này từ app <strong>{current.appVersion}</strong></> : null}.
                      {(current.resultEntry !== undefined || current.widgetResponses.length > 0) && ' Dưới đây là những gì log có, không phải body của response.'}
                    </p>
                  )}
                  {current.resultEntry !== undefined && (() => {
                    const e = entries[current.resultEntry]
                    const received = current.marks.received
                    return (
                      <>
                        <h5 className="fl-resp-h"><span className={`tag ${current.result === 'error' ? 'cns-error' : 'cns-res'}`}>SDK {current.result === 'error' ? 'lỗi' : 'xong'}</span> View Response của SDK trong mini app · <Link to={logLink(current.resultEntry)}>mở dòng log</Link></h5>
                        <div className="fl-code"><JsonTree key={`s${current.id}`} value={{
                          result: current.result === 'error' ? 'View Error Response' : 'View Success Response',
                          requestId: current.requestId,
                          blockId: current.blockId,
                          time: e.clock,
                          ...(received !== undefined ? { afterHttpLineMs: e.time - received } : {}),
                        }} /></div>
                      </>
                    )
                  })()}
                  {current.widgetResponses.map(i => {
                    const e = entries[i]
                    const end = current.marks.sdk ?? current.marks.parsed ?? current.marks.received ?? e.time
                    return (
                      <div key={i}>
                        <h5 className="fl-resp-h"><span className="tag cns-res">Widget API</span> [CORNERSTONE API] response api · widget Cornerstone ghi sau {fmt.ms(e.time - end)} · <Link to={logLink(i)}>mở dòng log</Link></h5>
                        <div className="fl-code"><JsonTree key={`w${i}`} value={extractPayload(e.message) ?? e.message} openDepth={2} /></div>
                      </div>
                    )
                  })}
                </div>
              </div>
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

const SDK_NAMES: Record<string, string> = {
  init: 'init: bắt đầu gọi', parsedData: 'parsedData: response', tracking: 'tracking: sự kiện gửi đi',
  'CORNERSTONE API': 'CORNERSTONE API: widget gọi API', 'CORNERSTONE OBSERVER': 'CORNERSTONE OBSERVER',
}

/** Every line the Cornerstone SDK wrote itself, for the Cornerstone team to read as is. */
function SdkLogs({ log }: { log: LoadedLog }) {
  const counts = log.cns.sdkLogs
  const names = Object.keys(counts)
  const [name, setName] = useState('')
  const [openIndex, setOpenIndex] = useState<number | null>(null)
  if (!names.length) return null
  const lines = log.parsed.entries.filter(e => { const n = cnsSelfLog(e); return n !== null && (!name || n === name) })
  const total = names.reduce((n, k) => n + counts[k], 0)
  return (
    <section className="panel fl-flush" aria-labelledby="sdk-h">
      <div className="fl-panel-head">
        <h2 id="sdk-h" className="fl-h2">Log Cornerstone tự ghi · {total} dòng</h2>
        <span className="fl-muted">Dòng <code>[Method: CORNERSTONE] cornerstone::…</code> (SDK) và <code>[CORNERSTONE …]</code> của widget <code>vn.momo.cornerstone</code>, giữ nguyên nội dung (đã che dữ liệu nhạy cảm)</span>
      </div>
      <div className="dbg-chips fl-sdk-chips" role="tablist" aria-label="Loại log SDK">
        <button type="button" role="tab" aria-selected={!name} className={`dbg-chip${!name ? ' is-on' : ''}`} onClick={() => setName('')}>Tất cả <span>{total}</span></button>
        {names.map(k => <button key={k} type="button" role="tab" aria-selected={name === k} className={`dbg-chip${name === k ? ' is-on' : ''}`} onClick={() => setName(k)}>{SDK_NAMES[k] ?? k} <span>{counts[k]}</span></button>)}
      </div>
      <ol className="fl-sdk-list">
        {lines.map(e => {
          const kind = cnsSelfLog(e)!
          const role = cnsLineRole(e)
          const open = openIndex === e.index
          return (
            <li key={e.index}>
              <button type="button" className="fl-sdk-row" aria-expanded={open} onClick={() => setOpenIndex(open ? null : e.index)}>
                <span className="fl-line-time">{e.clock}</span>
                <span className={`tag cns-${role?.tone ?? 'sdk'}`}>{kind}</span>
                <span className="fl-sdk-sum">{sdkSummary(e)}</span>
                <span className="fl-muted">{open ? 'Thu gọn' : 'Xem JSON'}</span>
              </button>
              {open && (
                <div className="fl-sdk-body">
                  <div className="fl-code"><JsonTree value={extractPayload(e.message) ?? e.message} openDepth={2} /></div>
                  <Link to={logLink(e.index)}>Mở dòng {e.line} trong Xem log</Link>
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

const MOUNT_STATE: Record<CnsMountState, { label: string, cls: string, title: string }> = {
  request: { label: 'có request', cls: 'tag-success', title: 'Block gửi request /v1/app của riêng nó' },
  response: { label: 'chỉ có response', cls: '', title: 'Không có request riêng; SDK vẫn ghi View Response (dữ liệu về cùng request của block khác)' },
  none: { label: 'không request', cls: 'tag-warning', title: 'Block được gắn nhưng không thấy request lẫn response trong log' },
}

/** Each burst of package_version_metric lines: the blocks the SDK mounted together, and the tap or screen change before it. */
function MountGroups({ log }: { log: LoadedLog }) {
  const groups = log.cns.mounts
  const multi = groups.filter(g => g.refIds.length > 1).length
  const [onlyMulti, setOnlyMulti] = useState(multi > 0)
  if (!groups.length) return null
  const shown = onlyMulti ? groups.filter(g => g.refIds.length > 1) : groups
  return (
    <section className="panel fl-flush" aria-labelledby="mount-h">
      <div className="fl-panel-head">
        <h2 id="mount-h" className="fl-h2">Lượt gắn block</h2>
        <span className="fl-muted">Các dòng <code>package_version_metric</code> cách nhau dưới 150 ms là một lượt. Cột "Do" là lần bấm hoặc lần chuyển màn hình ngay trước.</span>
        <label className="fl-check">
          <input type="checkbox" checked={onlyMulti} onChange={e => setOnlyMulti(e.target.checked)} />
          Chỉ lượt có từ 2 refID ({multi})
        </label>
      </div>
      <div className="fl-table-wrap">
        <table className="fl-table fl-mounts">
          <thead>
            <tr>
              <th scope="col">Thời điểm</th><th scope="col">Mini app</th><th scope="col">Do</th>
              <th scope="col" className="num">refID</th><th scope="col">Block đã gắn (refID · blockID · request)</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(g => (
              <tr key={g.id} className={g.refIds.length > 1 ? 'is-multi' : ''}>
                <td><Link to={logLink(g.mounts[0].entry)} className="fl-mono">{g.clock.slice(0, 12)}</Link></td>
                <th scope="row">{g.service}</th>
                <td>
                  {g.trigger ? (
                    <Link to={logLink(g.trigger.entry)} title={`${fmt.ms(g.trigger.gapMs)} trước lượt gắn`}>
                      {g.trigger.kind === 'click' ? 'Bấm ' : g.trigger.kind === 'open' ? 'Mở ' : 'Vào '}<code>{g.trigger.label}</code>
                    </Link>
                  ) : <span className="fl-muted">—</span>}
                </td>
                <td className="num"><strong className={g.refIds.length > 1 ? 'is-warning' : ''}>{g.refIds.length}</strong></td>
                <td>
                  <ul className="fl-mount-list">
                    {g.mounts.map(m => (
                      <li key={m.blockId}>
                        <Link to={logLink(m.entry)} title="Mở dòng package_version_metric"><code className="fl-mount-ref">{m.refId}</code> <code>{m.blockId}</code></Link>
                        <span className={`tag ${MOUNT_STATE[m.state].cls}`} title={MOUNT_STATE[m.state].title}>{MOUNT_STATE[m.state].label}</span>
                        {m.packageVersion && <span className="fl-muted">{m.packageVersion}{m.variant ? ` · ${m.variant}` : ''}</span>}
                      </li>
                    ))}
                  </ul>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="fl-note">"Do" được ghép theo thời gian: lần bấm trong 1,5 s trước lượt gắn, nếu không có thì lần chuyển màn hình trong 3 s. Log không ghi trực tiếp lần bấm nào gắn block nào.</p>
    </section>
  )
}
