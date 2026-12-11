import { useEffect, useMemo, useState } from 'react'
import type { LoadedLog } from '../../context/FeedbackLogContext'
import { appLabel } from '../../lib/feedbackLog/analyze'
import { buildFlows, buildSessionFlow, type FlowEdge, type FlowScreen, type FlowStepKind, type FlowVisit } from '../../lib/feedbackLog/flow'

const STEP: Record<FlowStepKind, { label: string, cls: string }> = {
  enter: { label: 'Vào', cls: 'k-enter' },
  click: { label: 'Bấm', cls: 'k-click' },
  mount: { label: 'Gắn block', cls: 'k-mount' },
  shown: { label: 'Hiển thị', cls: 'k-shown' },
  snapshot: { label: 'Chụp màn hình', cls: 'k-snap' },
  sheet: { label: 'Bảng / popup', cls: 'k-sheet' },
  error: { label: 'Lỗi', cls: 'k-error' },
  api: { label: 'API', cls: 'k-api' },
  cns: { label: 'Cornerstone', cls: 'k-cns' },
  leave: { label: 'Rời', cls: 'k-enter' },
}
const SLOW_SHOWN_MS = 3000
const sec = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace('.', ',')} s` : `${Math.max(0, Math.round(n))} ms`)

/**
 * The path through the mini app picked in the filter: where the user came from, each screen with
 * animated arrows between them, and, for the screen picked, what the user did there.
 */
export default function FlowPanel({ log, appId, onLine, onRange, range = null, onApp }: {
  log: LoadedLog
  /** '' = the whole session, every app */
  appId: string
  onLine: (index: number) => void
  onRange?: (range: { start: number, end: number, label: string } | null) => void
  range?: { start: number, end: number, label: string } | null
  /** Open one app's flow (session mode) */
  onApp?: (appId: string) => void
}) {
  const names = log.overview.appNames
  const session = !appId
  const visits = useMemo(() => {
    if (appId) return buildFlows(log.parsed, log.cns, names, appId)
    const v = buildSessionFlow(log.parsed, log.cns, names)
    return v ? [v] : []
  }, [log, names, appId])
  const [visitIdx, setVisitIdx] = useState(0)
  const [screenId, setScreenId] = useState('')
  const [open, setOpen] = useState(true)
  const [play, setPlay] = useState(0)
  useEffect(() => { setVisitIdx(0); setScreenId('') }, [appId])

  const name = session ? 'phiên' : appLabel(names, appId)
  if (!visits.length) {
    if (session) return <section className="panel mf-panel" aria-label="Luồng người dùng"><p className="fl-muted">Không vẽ được luồng: log không có sự kiện màn hình (MoMoTracker <code>auto_screen_navigated</code>, <code>onFocusTrack</code>). Bản app cũ thường không ghi các sự kiện này.</p></section>

    return (
      <section className="panel mf-panel" aria-label={`Luồng người dùng trong ${name}`}>
        <p className="fl-muted">Không vẽ được luồng của <strong>{name}</strong>: log không có dòng mở mini app (<code>start miniapp</code>, <code>trail_start</code>) hay sự kiện màn hình (<code>auto_screen_navigated</code>, <code>onFocusTrack</code>) của app này. Bản app cũ thường không ghi các sự kiện MoMoTracker này vào log.</p>
      </section>
    )
  }
  const visit = visits[Math.min(visitIdx, visits.length - 1)]
  const screen = visit.screens.find(s => s.id === screenId) ?? pickDefault(visit)
  const order = [...new Set(visit.screens.map(s => s.appId))]
  const card = (s: FlowScreen) => (
    <button type="button" className={`mf-card${s === screen ? ' is-on' : ''}${s.errorCount ? ' is-error' : ''}`} aria-pressed={s === screen} onClick={() => setScreenId(s.id)}>
      <strong>{s.name}</strong>
      <span className="fl-muted">{s.clock.slice(0, 8)} · ở {sec(s.durationMs)}</span>
      <span className="mf-chips">
        {s.apiCount > 0 && <span className="mf-chip c-api">{s.apiCount} API</span>}
        {s.cnsCount > 0 && <span className="mf-chip c-cns">{s.cnsCount} CNS</span>}
        {s.clickCount > 0 && <span className="mf-chip c-click">{s.clickCount} lần bấm</span>}
        {s.shownMs !== undefined && <span className={`mf-chip ${s.shownMs >= SLOW_SHOWN_MS ? 'c-warn' : 'c-ok'}`}>hiện {sec(s.shownMs)}</span>}
        {s.snapshot && <span className="mf-chip c-snap">chụp MH</span>}
        {s.errorCount > 0 && <span className="mf-chip c-error">{s.errorCount} lỗi</span>}
      </span>
    </button>
  )

  return (
    <section className="panel mf-panel" aria-labelledby="mf-h">
      <div className="mf-head">
        <div>
          <h2 id="mf-h" className="fl-h2">{session ? 'Luồng người dùng trong phiên' : `Luồng người dùng trong ${name}`}</h2>
          <p className="fl-muted">{session ? `Từ ${visit.clock.slice(0, 8)} · ${visit.summary}` : `Lần mở ${visits.indexOf(visit) + 1}/${visits.length} · ${visit.clock.slice(0, 8)} · ${visit.summary}`}</p>
        </div>
        <div className="mf-actions">
          {visits.length > 1 && (
            <div className="segmented" role="tablist" aria-label="Lần mở">
              {visits.map((v, i) => (
                <button key={v.start} type="button" role="tab" aria-selected={v === visit} className={v === visit ? 'active' : ''} onClick={() => { setVisitIdx(i); setScreenId('') }}>Lần {i + 1} · {v.clock.slice(0, 5)}</button>
              ))}
            </div>
          )}
          <button type="button" className="btn btn-primary btn-sm" onClick={() => { setOpen(true); setPlay(p => p + 1) }} disabled={!visit.screens.length}>▶ Phát lại</button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Thu gọn' : 'Mở luồng'}</button>
        </div>
      </div>

      {open && (
        <>
          {visit.noScreens && <p className="notice mf-note">Log có lượt mở {name} nhưng không có sự kiện màn hình bên trong app (MoMoTracker <code>auto_screen_navigated</code>), nên chỉ thấy điểm vào và điểm ra.</p>}
          <div className="mf-scroll">
            <ol className="mf-flow" key={play} aria-label="Các bước, theo thời gian">
              {!session && (
                <li className="mf-end">
                  <span className="mf-end-cap">Mở từ</span>
                  {visit.from ? <button type="button" className="mf-link" onClick={() => onLine(visit.from!.entry)}><strong>{visit.from.label}</strong>{visit.from.tap && <span>bấm <code>{visit.from.tap}</code></span>}</button> : <span className="fl-muted">Không rõ</span>}
                </li>
              )}
              {session
                ? runsOf(visit.screens).map((run, r) => (
                  <li key={run[0].id} className="mf-pair">
                    {r > 0 && <Edge edge={visit.edges[visit.screens.indexOf(run[0])]} />}
                    <div className={`mf-group c${order.indexOf(run[0].appId) % 8 + 1}`}>
                      <span className="mf-group-head">
                        {onApp && !NOT_AN_APP.test(run[0].appId)
                          ? <button type="button" onClick={() => onApp(run[0].appId)} title="Xem luồng riêng của app này">{appLabel(names, run[0].appId)} ›</button>
                          : <span>{appLabel(names, run[0].appId)}</span>}
                      </span>
                      <ol className="mf-flow">
                        {run.map((s, i) => (
                          <li key={s.id} className="mf-pair">
                            {i > 0 && <Edge edge={visit.edges[visit.screens.indexOf(s)]} />}
                            <Step index={visit.screens.indexOf(s)} play={play > 0}>{card(s)}</Step>
                          </li>
                        ))}
                      </ol>
                    </div>
                  </li>
                ))
                : visit.screens.map((s, i) => (
                  <li key={s.id} className="mf-pair">
                    <Edge edge={visit.edges[i]} />
                    <Step index={i + 1} play={play > 0}>{card(s)}</Step>
                  </li>
                ))}
              {!session && visit.to && (
                <li className="mf-pair">
                  <Edge edge={visit.edges[visit.screens.length]} />
                  <Step index={visit.screens.length + 1} play={play > 0}>
                    <div className="mf-end">
                      <span className="mf-end-cap">Rời mini app</span>
                      <button type="button" className="mf-link" onClick={() => onLine(visit.to!.entry)}><strong>{visit.to.label}</strong><span>{visit.to.clock.slice(0, 8)}</span></button>
                    </div>
                  </Step>
                </li>
              )}
            </ol>
          </div>
          <p className="fl-note mf-legend">{session
            ? 'Mũi tên chạy theo thứ tự thời gian · số trên mũi tên: thời gian từ bước trước · mỗi khung màu là một app · bấm một màn hình để xem người dùng đã làm gì, bấm tên app để xem luồng riêng của app đó'
            : 'Mũi tên chạy theo thứ tự thời gian · số trên mũi tên: thời gian từ bước trước · khung nét đứt: ngoài mini app · bấm một màn hình để xem người dùng đã làm gì'}</p>
          {screen && <ScreenDetail screen={screen} visit={visit} onLine={onLine} onRange={onRange} range={range} />}
        </>
      )}
    </section>
  )
}

/** The screen with the most going on, so the detail opens on something useful. */
function pickDefault(v: FlowVisit): FlowScreen | undefined {
  return [...v.screens].sort((a, b) => (b.clickCount * 3 + b.cnsCount + (b.snapshot ? 5 : 0)) - (a.clickCount * 3 + a.cnsCount + (a.snapshot ? 5 : 0)))[0]
}

/** Screens in a row that belong to the same app. */
function runsOf(screens: FlowScreen[]): FlowScreen[][] {
  const out: FlowScreen[][] = []
  for (const s of screens) {
    const last = out[out.length - 1]
    if (last && last[0].appId === s.appId) last.push(s)
    else out.push([s])
  }
  return out
}

/** Hosts (login, splash, feedback wrapper): no flow of their own worth opening. */
const NOT_AN_APP = /^vn\.momo\.(compose-global|core)/

function Edge({ edge }: { edge?: FlowEdge }) {
  return (
    <div className="mf-edge" role="img" aria-label={edge ? `${edge.via}, ${sec(edge.ms)}` : undefined}>
      <span className="mf-edge-top">{edge ? sec(edge.ms) : ''}</span>
      <svg className="mf-arrow" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
        <line x1="0" y1="5" x2="92" y2="5" />
        <path d="M92 1 L100 5 L92 9 Z" />
      </svg>
      <span className="mf-edge-bottom" title={edge?.via}>{edge?.via}</span>
    </div>
  )
}

function Step({ index, play, children }: { index: number, play: boolean, children: React.ReactNode }) {
  return <div className={`mf-step${play ? ' is-play' : ''}`} style={{ animationDelay: `${index * 0.7}s` }}>{children}</div>
}

function ScreenDetail({ screen, visit, onLine, onRange, range }: {
  screen: FlowScreen
  visit: FlowVisit
  onLine: (index: number) => void
  onRange?: (range: { start: number, end: number, label: string } | null) => void
  range: { start: number, end: number, label: string } | null
}) {
  const [all, setAll] = useState(false)
  const steps = all ? screen.steps : screen.steps.filter(s => !s.technical)
  const technical = screen.steps.length - screen.steps.filter(s => !s.technical).length
  const prev = visit.screens[visit.screens.indexOf(screen) - 1]?.name ?? visit.from?.label
  const next = visit.screens[visit.screens.indexOf(screen) + 1]?.name ?? visit.to?.label
  const filtering = range?.start === screen.start && range.end === screen.end
  return (
    <div className="mf-detail">
      <div className="mf-detail-head">
        <div>
          <h3 className="fl-h2">{screen.name} · người dùng đã làm gì</h3>
          <p className="fl-muted">{screen.clock} · ở {sec(screen.durationMs)}{prev ? ` · từ ${prev}` : ''}{next ? ` · sang ${next}` : ''}</p>
        </div>
        <div className="mf-actions">
          <div className="segmented" role="tablist" aria-label="Hiện trong chi tiết">
            <button type="button" role="tab" aria-selected={!all} className={!all ? 'active' : ''} onClick={() => setAll(false)}>Hành động</button>
            <button type="button" role="tab" aria-selected={all} className={all ? 'active' : ''} onClick={() => setAll(true)}>Tất cả{technical ? ` (+${technical} API, CNS)` : ''}</button>
          </div>
          {onRange && <button type="button" className="btn btn-outline btn-sm" onClick={() => onRange(filtering ? null : { start: screen.start, end: screen.end, label: screen.name })}>{filtering ? 'Bỏ lọc màn hình' : 'Lọc log theo màn hình này'}</button>}
        </div>
      </div>
      <ol className="mf-steps">
        {steps.map((s, i) => (
          <li key={i} className={`mf-row ${STEP[s.kind].cls}`}>
            <span className="fl-line-time">{s.clock.slice(0, 12)}</span>
            <span className="mf-kind">{STEP[s.kind].label}</span>
            <span className="mf-text">{s.text}{s.note && <span className="fl-muted"> · {s.note}</span>}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onLine(s.entry)}>dòng log →</button>
          </li>
        ))}
      </ol>
      <p className="fl-note">Một lần bấm thường ghi 2 sự kiện (auto_component_clicked và service_button_clicked): tool gộp làm một. API được gán đúng mini app nhờ <code>map_appId</code> trong header; việc chia cho từng màn hình là theo thời gian.</p>
    </div>
  )
}
