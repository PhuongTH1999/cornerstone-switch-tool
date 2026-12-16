import { useEffect, useState } from 'react'
import WebadminFeedback from '../../components/miniapp/WebadminFeedback'
import { isLocalHost, parseEnv } from '../../lib/webadmin/feedbackProxy'
import { readListLink, type ListLink } from '../../lib/webadmin/client'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import FlowPanel from '../../components/miniapp/FlowPanel'
import FeedbackShots from '../../components/miniapp/FeedbackShots'
import { useFeedbackLog, type LoadedLog } from '../../context/FeedbackLogContext'
import { FILE_IMPORT, LogDropzone, LogFileBar } from '../../components/miniapp/LogImport'
import { appLabel, fmt, shortAppId, type Issue, type JourneyStop } from '../../lib/feedbackLog/analyze'
import Icon from '../../components/Icon'
import '../../styles/miniapp.scss'

/** Same app → same colour across the journey. Eight hues, defined as CSS variables (light and dark). */
const colourIndex = (appId: string, order: string[]) => (order.indexOf(appId) % 8) + 1

const SEVERITY: Record<Issue['severity'], { label: string, cls: string }> = {
  high: { label: 'Nghiêm trọng', cls: 'tag-danger' },
  medium: { label: 'Cần xem', cls: 'tag-warning' },
  low: { label: 'Nhẹ', cls: '' },
}

export const logLink = (entryIndex: number) => `/miniapp/feedback/log?line=${entryIndex}`

export default function FeedbackLogPage() {
  const { log, clear } = useFeedbackLog()
  const [params, setParams] = useSearchParams()
  // A link from the Miniapp home (?env=&range=&search=…) opens the Webadmin list with that filter
  const [link] = useState<ListLink | null>(() => readListLink(params, parseEnv))
  useEffect(() => {
    if (!link) return
    if (log) clear()
    setParams({}, { replace: true })
  }, [link]) // once, on arrival
  return (
    <main className="page fl-page">
      {/* The tab above already names the page, so the title is for screen readers only */}
      <h1 className="sr-only">Log feedback</h1>
      {log ? <><LogFileBar /><Overview log={log} /></> : <SourcePicker link={link} />}
    </main>
  )
}

type Source = 'webadmin' | 'file'
const SOURCE_KEY = 'miniapp.feedbackSource'

/** Where the log comes from: Webadmin (local CLI) or a dropped file. The choice is remembered on this browser. */
function SourcePicker({ link }: { link: ListLink | null }) {
  const [source, setSourceState] = useState<Source>(() => {
    if (link) return 'webadmin'
    const saved = localStorage.getItem(SOURCE_KEY)
    if (saved === 'webadmin' || saved === 'file') return saved
    // Webadmin needs the CLI on this machine, so only a local App Hub starts there
    return isLocalHost(window.location.host) ? 'webadmin' : 'file'
  })
  const setSource = (s: Source) => { setSourceState(s); localStorage.setItem(SOURCE_KEY, s) }
  // No source tabs: Webadmin leads, a small link opens the file drop and another link comes back.
  // The way back only shows on a local App Hub, the one place the CLI can run.
  if (!FILE_IMPORT) return <WebadminFeedback link={link} />
  if (source === 'webadmin') return <WebadminFeedback link={link} onUseFile={() => setSource('file')} />
  return (
    <div className="fl-stack">
      {isLocalHost(window.location.host) && (
        <button type="button" className="btn btn-outline btn-sm fl-filebar-back wa-back" onClick={() => setSource('webadmin')}>
          <Icon name="arrow" size={16} />Lấy từ Webadmin
        </button>
      )}
      <LogDropzone />
    </div>
  )
}

function Overview({ log }: { log: LoadedLog }) {
  const o = log.overview
  const names = o.appNames
  const noisePct = o.lineCount ? Math.round((o.noiseCount / o.lineCount) * 100) : 0
  const fb = o.feedback
  const fbApp = fb?.miniAppId ? appLabel(names, fb.miniAppId) : ''
  // Opened from Webadmin and the log has no report line (cut before the feedback was sent, or sent from a
  // screen that does not log it): what the user wrote still comes from Webadmin itself
  const wa = !fb ? log.detail : undefined
  const sentClock = wa?.time ? new Date(wa.time).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false }) : ''
  const cutBefore = wa?.time ? Date.parse(wa.time) > o.endTime : false

  return (
    <div className="fl-stack">
      <section className={`panel fl-feedback${log.origin ? ' has-shots' : ''}`} aria-labelledby="fb-h">
        <div>
          <h2 id="fb-h" className="fl-h2">Người dùng viết</h2>
          {fb ? (
            <>
              <p className="fl-quote">{fb.text ? `"${fb.text}"` : 'Người dùng không viết nội dung.'}</p>
              <p className="fl-source">Lấy từ dòng <Link to={logLink(fb.entryIndex)}><code>MiniAppErrorContext › report error › issueDesc</code></Link></p>
            </>
          ) : wa ? (
            <>
              <p className="fl-quote">{wa.text ? `"${wa.text}"` : 'Người dùng không viết nội dung.'}</p>
              <p className="fl-source">
                Lấy từ Webadmin. Log không có dòng <code>MiniAppErrorContext report error</code>
                {cutBefore ? `: file log dừng lúc ${o.endClock.slice(0, 8)}, góp ý gửi lúc ${sentClock}.` : '.'}
              </p>
            </>
          ) : (
            <p className="notice">Không thấy dòng <code>MiniAppErrorContext report error</code> trong log, nên không biết người dùng viết gì. Có thể file bị cắt trước lúc gửi góp ý.</p>
          )}
        </div>
        {fb && (
          <dl className="fl-facts">
            <div><dt>Gửi từ màn hình</dt><dd>{fb.screenId || '—'} <code>{fb.featureCode}</code></dd></div>
            <div><dt>Mini app</dt><dd>{fbApp} <code>{shortAppId(fb.miniAppId)}</code></dd></div>
            <div><dt>Nhãn người dùng chọn</dt><dd>{fb.label || '—'} <code>{fb.labelId}</code></dd></div>
            <div><dt>Loại (issueType)</dt><dd>{fb.issueType || '—'} <code>{fb.typeLevel3}</code></dd></div>
          </dl>
        )}
        {wa && (
          <dl className="fl-facts">
            <div><dt>Gửi từ màn hình</dt><dd>{wa.screenId || '—'} <code>{wa.featureCode}</code></dd></div>
            <div><dt>Mini app</dt><dd>{wa.miniAppId ? <>{appLabel(names, wa.miniAppId)} <code>{shortAppId(wa.miniAppId)}</code></> : '—'}</dd></div>
            <div><dt>Nhãn người dùng chọn</dt><dd>{wa.label || '—'}</dd></div>
            <div><dt>Nguồn</dt><dd><code>{wa.source || '—'}</code>{sentClock && ` · gửi lúc ${sentClock}`}</dd></div>
          </dl>
        )}
        {/* Opened from Webadmin: the screenshots the user attached sit next to what they wrote */}
        {log.origin && <FeedbackShots images={log.images ?? []} />}
      </section>

      <section className="panel fl-device" aria-label="Thông tin máy và log">
        <div className="fl-device-facts">
          <div><span>Thiết bị</span><strong>{[o.device.deviceName, o.device.os && o.device.os.charAt(0) + o.device.os.slice(1).toLowerCase()].filter(Boolean).join(' · ') || '—'}</strong></div>
          <div><span>App MoMo</span><strong>{o.device.appCode ? `${o.device.appCode} (${o.device.appVersion})` : '—'}</strong></div>
          <div><span>RAM trống</span><strong>{o.device.memoryTotalGb ? `${fmt.gb(o.device.memoryFreeGb)} / ${fmt.gb(o.device.memoryTotalGb)} GB` : '—'}</strong></div>
          <div><span>Mạng · quyền vị trí</span><strong>{[o.device.network, o.device.locationPermission].filter(Boolean).join(' · ') || '—'}</strong></div>
          <div><span>Thời lượng</span><strong>{fmt.duration(o.endTime - o.startTime)}</strong></div>
        </div>
        <div className="fl-device-stats">
          <div><strong>{fmt.int(o.lineCount)}</strong><span>dòng log, {o.batches} lô</span></div>
          <div><strong>{o.issues.length}</strong><span>vấn đề phát hiện</span></div>
          <div><strong>{noisePct}%</strong><span>là log nền</span></div>
          <div><strong>{fmt.int(o.maskedCount + (log.maskedBefore ?? 0))}</strong><span>chỗ nhạy cảm đã che</span></div>
        </div>
      </section>

      <Journey log={log} />

      <SessionFlow log={log} />

      <div className="fl-columns">
        <section className="panel" aria-labelledby="issues-h">
          <h2 id="issues-h" className="fl-h2">{o.issues.length ? `${o.issues.length} vấn đề kỹ thuật trong phiên` : 'Không thấy vấn đề kỹ thuật nào'}</h2>
          {fb?.miniAppId && <p className="fl-muted">Vấn đề ở {fbApp}, nơi người dùng gửi góp ý, được xếp lên đầu.</p>}
          <ol className="fl-issues">
            {o.issues.map((issue, i) => (
              <li key={issue.id} id={`issue-${i + 1}`}>
                <span className="fl-issue-no">{i + 1}</span>
                <div className="fl-issue-body">
                  <div className="fl-issue-title">
                    <strong>{issue.title}</strong>
                    <span className={`tag ${SEVERITY[issue.severity].cls}`}>{SEVERITY[issue.severity].label}</span>
                    {issue.inferred && <span className="tag tag-info">Suy luận</span>}
                  </div>
                  <div className="fl-issue-meta">
                    <span>{issue.firstClock.slice(0, 8)}{issue.lastClock !== issue.firstClock ? ` – ${issue.lastClock.slice(0, 8)}` : ''}</span>
                    {issue.appName && <span>{issue.appName}</span>}
                    <span>{issue.count} dòng</span>
                  </div>
                  {issue.desc && <p>{issue.desc}</p>}
                  <code className="fl-evidence">{issue.evidence}</code>
                  <Link to={logLink(issue.entryIndexes[0])}>Xem trong log →</Link>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <div className="fl-stack">
          <section className="panel" aria-labelledby="apps-h">
            <h2 id="apps-h" className="fl-h2">Mini app trong log</h2>
            <div className="fl-table-wrap">
              <table className="fl-table">
                <thead>
                  <tr><th scope="col">Mini app</th><th scope="col">Build</th><th scope="col" className="num">Load time</th><th scope="col">Cornerstone</th></tr>
                </thead>
                <tbody>
                  {o.miniApps.map(app => (
                    <tr key={app.appId}>
                      <th scope="row"><div>{app.name || <em className="fl-muted">Không có tên trong log</em>}</div><code>{shortAppId(app.appId)}</code></th>
                      <td>{app.build && app.build !== '0' ? `#${app.build}` : '—'}</td>
                      <td className="num">{app.loadTimesMs.length ? app.loadTimesMs.map(fmt.ms).join(' · ') : '—'}</td>
                      <td>{app.cnsPackages.length ? app.cnsPackages.map(p => <span key={p} className="tag">{p}</span>) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="fl-note">Tên lấy từ <code>props.name.vi</code> khi mở mini app. Load time là số app tự ghi ở dòng <code>onRenderedState done! Load time</code>.</p>
          </section>

          <section className="panel" aria-labelledby="api-h">
            <h2 id="api-h" className="fl-h2">{o.requestCount} request · {o.apis.length} endpoint</h2>
            <ul className="fl-bars">
              {o.apis.slice(0, 8).map(api => (
                <li key={api.path}>
                  <span className="fl-bar-label" title={api.path}>{api.path}</span>
                  <span className="fl-bar-track"><span style={{ width: `${(api.count / o.apis[0].count) * 100}%` }} /></span>
                  <span className="num">{api.count}</span>
                </li>
              ))}
            </ul>
            <p className="fl-note">Log chỉ ghi request, không ghi response, nên không biết API nào trả lỗi.</p>
          </section>
        </div>
      </div>
    </div>
  )
}

/** Every screen of the session as a flow (only here, not in Xem log); a line, an app or a screen's lines open in Xem log. */
function SessionFlow({ log }: { log: LoadedLog }) {
  const navigate = useNavigate()
  return (
    <FlowPanel
      log={log}
      appId=""
      onLine={i => navigate(logLink(i))}
      onApp={(a, at) => navigate(`/miniapp/feedback/log?app=${encodeURIComponent(a)}&at=${at}`)}
      onRange={r => { if (r) navigate(`/miniapp/feedback/log?${new URLSearchParams({ from: String(r.start), to: String(r.end), screen: r.label })}`) }}
    />
  )
}

/** Stops listed under the bar before "Xem tất cả" */
const STOPS_SHOWN = 12

function Journey({ log }: { log: LoadedLog }) {
  const o = log.overview
  const stops = o.journey
  const [allStops, setAllStops] = useState(false)
  if (!stops.length) return null
  const start = o.startTime
  const span = Math.max(1, o.endTime - start)
  const pct = (t: number) => `${((t - start) / span) * 100}%`
  const order = [...new Set(stops.map(s => s.appId))]
  const visits = stops.filter(s => s.type === 'open')
  const source = o.feedbackSource
  // Two rows of issue markers: a marker drops to the lower row when it would touch one in the upper row
  const markerRows = (() => {
    const rows: number[] = []
    const lastAt = [-Infinity, -Infinity]
    o.issues.map((issue, i) => ({ i, at: (issue.firstTime - start) / span })).sort((a, b) => a.at - b.at).forEach(({ i, at }) => {
      const row = at - lastAt[0] >= 0.025 ? 0 : at - lastAt[1] >= 0.025 ? 1 : 0
      rows[i] = row
      lastAt[row] = at
    })
    return rows
  })()

  // Minute ticks
  const ticks: number[] = []
  const stepMs = span > 30 * 60000 ? 5 * 60000 : span > 8 * 60000 ? 60000 : 30000
  for (let t = Math.ceil(start / stepMs) * stepMs; t <= o.endTime; t += stepMs) ticks.push(t)
  const tz = log.parsed.timezone
  const clockAt = (t: number) => {
    const offset = /GMT([+-])(\d\d):(\d\d)/.exec(tz)
    const minutes = offset ? (offset[1] === '-' ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3])) : 0
    return new Date(t + minutes * 60000).toISOString().slice(11, 16)
  }

  return (
    <section className="panel" aria-labelledby="journey-h">
      <div className="section-head">
        <h2 id="journey-h" className="fl-h2">Hành trình: {visits.length} lần mở mini app, {stops.length - visits.length} lần chuyển màn hình</h2>
        <span className="fl-muted">Số trong vòng tròn là vấn đề bên dưới</span>
      </div>
      {source && <p className="fl-muted">Màn góp ý được mở từ <code>sourceFromForTracking = {source.from}</code>{source.appId ? <> ({appLabel(o.appNames, source.appId)})</> : null}.</p>}
      <div className="fl-timeline">
        <div className="fl-marks">
          {o.issues.map((issue, i) => (
            <a key={issue.id} href={`#issue-${i + 1}`} className={`fl-mark${markerRows[i] ? ' is-low' : ''} sev-${issue.severity}`} style={{ left: pct(issue.firstTime) }} aria-label={`Vấn đề ${i + 1}: ${issue.title}`}>{i + 1}</a>
          ))}
        </div>
        <div className="fl-track">
          {stops.map((stop, i) => (
            <span key={i} className={`fl-seg c${colourIndex(stop.appId, order)}`} style={{ left: pct(stop.time), width: `${(stop.durationMs / span) * 100}%` }} title={`${stop.clock.slice(0, 8)} ${stop.name} (${shortAppId(stop.appId)}) · ${fmt.ms(stop.durationMs)}`}>
              {stop.durationMs / span > 0.07 && <span>{stop.name}</span>}
            </span>
          ))}
        </div>
        <div className="fl-ticks">{ticks.map(t => <span key={t} style={{ left: pct(t) }}>{clockAt(t)}</span>)}</div>
      </div>
      <ol className="fl-stops" id="journey-stops">
        {(allStops ? stops : stops.slice(0, STOPS_SHOWN)).map((stop: JourneyStop, i) => (
          <li key={i}>
            <span className="fl-stop-time">{stop.clock.slice(0, 8)}</span>
            <span className={`fl-dot c${colourIndex(stop.appId, order)}`} />
            <span className="fl-stop-name">
              <span className="fl-stop-title">
                <Link to={logLink(stop.entryIndex)} title={stop.name}><strong>{stop.name}</strong></Link>
                <span className="fl-muted">{fmt.ms(stop.durationMs)}</span>
              </span>
              <code>{stop.type === 'screen' ? 'màn hình' : 'mở'} · {stop.code || shortAppId(stop.appId)}</code>
            </span>
          </li>
        ))}
      </ol>
      {stops.length > STOPS_SHOWN && (
        <button type="button" className="btn btn-ghost btn-sm fl-stops-more" aria-expanded={allStops} aria-controls="journey-stops" onClick={() => setAllStops(!allStops)}>
          {allStops ? 'Thu gọn' : `Xem tất cả ${stops.length} điểm dừng (còn ${stops.length - STOPS_SHOWN})`}
        </button>
      )}
    </section>
  )
}
