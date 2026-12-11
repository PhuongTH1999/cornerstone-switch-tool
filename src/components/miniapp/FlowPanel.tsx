import { createPortal } from 'react-dom'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { LoadedLog } from '../../context/FeedbackLogContext'
import { appLabel } from '../../lib/feedbackLog/analyze'
import { beforeFeedback, buildFlows, buildSessionFlow, type FlowEdge, type FlowScreen, type FlowStepKind, type FlowVisit } from '../../lib/feedbackLog/flow'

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
export default function FlowPanel({ log, appId, at, onLine, onRange, range = null, onApp }: {
  log: LoadedLog
  /** '' = the whole session, every app */
  appId: string
  onLine: (index: number) => void
  onRange?: (range: { start: number, end: number, label: string } | null) => void
  range?: { start: number, end: number, label: string } | null
  /** Open on the visit and screen at this moment (ms), e.g. the app frame clicked in the session flow */
  at?: number
  /** Open one app's flow at a moment (session mode) */
  onApp?: (appId: string, at: number) => void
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
  /** The whole flow in a full-screen dialog */
  const [full, setFull] = useState(false)
  /** Set while the PNG is being drawn: an off-screen copy of the flow is rendered for it */
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  // Session mode: the whole session, or only what led to the feedback (the default when there is one)
  const sentAt = log.overview.feedback ? log.parsed.entries[log.overview.feedback.entryIndex]?.time : undefined
  const lead = useMemo(() => (session && visits[0] ? beforeFeedback(visits[0], sentAt) : null), [session, visits, sentAt])
  const [scope, setScope] = useState<'feedback' | 'all'>('feedback')
  useEffect(() => {
    const i = at === undefined ? -1 : visits.findIndex(v => at >= v.start - 50 && at <= v.end)
    setVisitIdx(Math.max(0, i))
    setScreenId(i >= 0 ? visits[i].screens.find(s => at! >= s.start && at! < s.end)?.id ?? '' : '')
  }, [appId, at, visits])

  const name = session ? 'phiên' : appLabel(names, appId)
  if (!visits.length) {
    if (session) return <section className="panel mf-panel" aria-label="Luồng người dùng"><p className="fl-muted">Không vẽ được luồng: log không có sự kiện màn hình (MoMoTracker <code>auto_screen_navigated</code>, <code>onFocusTrack</code>). Bản app cũ thường không ghi các sự kiện này.</p></section>

    return (
      <section className="panel mf-panel" aria-label={`Luồng người dùng trong ${name}`}>
        <p className="fl-muted">Không vẽ được luồng của <strong>{name}</strong>: log không có dòng mở mini app (<code>start miniapp</code>, <code>trail_start</code>) hay sự kiện màn hình (<code>auto_screen_navigated</code>, <code>onFocusTrack</code>) của app này. Bản app cũ thường không ghi các sự kiện MoMoTracker này vào log.</p>
      </section>
    )
  }
  const narrowed = session && lead && scope === 'feedback'
  const visit = narrowed ? lead : visits[Math.min(visitIdx, visits.length - 1)]
  // Before the feedback, open on the screen the user left for it: that is what they were giving feedback about
  const lastBefore = narrowed ? [...visit.screens].reverse().find(s => !/feedback/i.test(s.name)) : undefined
  const screen = visit.screens.find(s => s.id === screenId) ?? lastBefore ?? pickDefault(visit)
  // Colours follow the whole session, so an app keeps its colour in both scopes
  const order = [...new Set((session ? visits[0] : visit).screens.map(s => s.appId))]
  const appName = (id: string) => ({ text: appLabel(names, id), colour: order.indexOf(id) % 8 + 1 })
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
  const units: Unit[] = [
    ...(!session ? [{
      key: 'from', idx: 0, node: (
        <div className="mf-end">
          <span className="mf-end-cap">Mở từ</span>
          {visit.from ? <button type="button" className="mf-link" onClick={() => onLine(visit.from!.entry)}><strong>{visit.from.label}</strong>{visit.from.tap && <span>bấm <code>{visit.from.tap}</code></span>}</button> : <span className="fl-muted">Không rõ</span>}
        </div>
      ),
    }] : []),
    ...visit.screens.map((s, i) => ({ key: s.id, idx: i + 1, appId: s.appId, time: s.start, edge: session && i === 0 ? undefined : visit.edges[i], node: card(s) })),
    ...(!session && visit.to ? [{
      key: 'to', idx: visit.screens.length + 1, edge: visit.edges[visit.screens.length], node: (
        <div className="mf-end">
          <span className="mf-end-cap">Rời mini app</span>
          <button type="button" className="mf-link" onClick={() => onLine(visit.to!.entry)}><strong>{visit.to.label}</strong><span>{visit.to.clock.slice(0, 8)}</span></button>
        </div>
      ),
    }] : []),
  ]

  const title = !session ? `Luồng người dùng trong ${name}` : narrowed ? 'Luồng người dùng trước khi góp ý' : 'Luồng người dùng trong phiên'
  const summary = session ? `Từ ${visit.clock.slice(0, 8)} · ${visit.summary}` : `Lần mở ${visits.indexOf(visit) + 1}/${visits.length} · ${visit.clock.slice(0, 8)} · ${visit.summary}`
  const visitTabs = (
    <>
          {visits.length > 1 && (
            <div className="segmented" role="tablist" aria-label="Lần mở">
              {visits.map((v, i) => (
                <button key={v.start} type="button" role="tab" aria-selected={v === visit} className={v === visit ? 'active' : ''} onClick={() => { setVisitIdx(i); setScreenId('') }}>Lần {i + 1} · {v.clock.slice(0, 5)}</button>
              ))}
            </div>
          )}
    </>
  )
  // Two big tabs right under the title: what led to the feedback, or the whole session
  const scopeTabs = session && lead && (
    <div className="mf-scope" role="tablist" aria-label="Phạm vi luồng">
      <button type="button" role="tab" aria-selected={scope === 'feedback'} className={`mf-scope-tab${scope === 'feedback' ? ' active' : ''}`} onClick={() => setScope('feedback')}>
        <strong>Người dùng feedback</strong>
        <span>{lead.screens.length} màn hình dẫn tới góp ý</span>
      </button>
      <button type="button" role="tab" aria-selected={scope === 'all'} className={`mf-scope-tab${scope === 'all' ? ' active' : ''}`} onClick={() => setScope('all')}>
        <strong>Toàn phiên</strong>
        <span>{visits[0].screens.length} màn hình, từ đầu tới cuối log</span>
      </button>
    </div>
  )
  const legend = session
    ? 'Mũi tên chạy theo thứ tự thời gian · số trên mũi tên: thời gian từ bước trước · mỗi khung màu là một app · bấm một màn hình để xem người dùng đã làm gì, bấm tên app để xem luồng riêng của app đó'
    : 'Mũi tên chạy theo thứ tự thời gian · số trên mũi tên: thời gian từ bước trước · khung nét đứt: ngoài mini app · bấm một màn hình để xem người dùng đã làm gì'

  const exportButton = (
    <button type="button" className="btn btn-outline btn-sm" onClick={() => { setExportError(''); setExporting(true) }} disabled={exporting || !visit.screens.length}>
      {exporting ? 'Đang tạo ảnh…' : '⤓ Tải ảnh PNG'}
    </button>
  )

  return (
    <section className="panel mf-panel" aria-labelledby="mf-h">
      <div className="mf-head">
        <div>
          <h2 id="mf-h" className="fl-h2">{title}</h2>
          <p className="fl-muted">{summary}</p>
        </div>
        <div className="mf-actions">
          {visitTabs}
          {exportButton}
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setFull(true)} disabled={!visit.screens.length}>⛶ Xem toàn màn hình</button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Thu gọn' : 'Mở luồng'}</button>
        </div>
      </div>

      {open && (
        <>
          {scopeTabs}
          {visit.noScreens && <p className="notice mf-note">Log có lượt mở {name} nhưng không có sự kiện màn hình bên trong app (MoMoTracker <code>auto_screen_navigated</code>), nên chỉ thấy điểm vào và điểm ra.</p>}
          <MeasuredSnake key={`${appId}-${visit.start}`} units={units} framed={session} label={appName} onApp={onApp} maxRows={INLINE_ROWS} onMore={() => setFull(true)} />
          <p className="fl-note mf-legend">{legend}</p>
          {screen && <ScreenDetail screen={screen} visit={visit} onLine={onLine} onRange={onRange} range={range} />}
        </>
      )}

      {exportError && <p className="notice notice-error mf-note" role="alert">{exportError}</p>}
      {exporting && (
        <FlowExport
          fileName={`luong-${(log.fileName.split('_')[0] || 'log').replace(/[^\w-]/g, '')}-${session ? (narrowed ? 'nguoi-dung-feedback' : 'toan-phien') : appId.replace(/^vn\.momo\./, '')}.png`}
          title={title} summary={summary} source={`${log.fileName} · ${log.overview.startClock.slice(0, 8)} – ${log.overview.endClock.slice(0, 8)}`}
          legend={`Mũi tên chạy theo thứ tự thời gian · số trên mũi tên: thời gian từ bước trước · lý do dưới mũi tên: lần bấm hoặc lần mở app ngay trước${session ? ' · mỗi khung màu là một app' : ' · khung nét đứt: ngoài mini app'}`}
          width={exportWidth(units.length)}
          onDone={err => { setExporting(false); setExportError(err) }}
        >
          <Snake units={units} width={exportWidth(units.length) - 48} framed={session} play={false} label={appName} />
        </FlowExport>
      )}

      {full && (
        <FlowDialog title={title} onClose={() => setFull(false)} actions={exportButton}>
          <div className="mf-dialog-head">
            {scopeTabs}
            <p className="fl-muted">{summary}</p>
            <div className="mf-actions">{visitTabs}</div>
          </div>
          <div className="mf-dialog-body">
            <div className="mf-dialog-flow">
              <MeasuredSnake key={`${appId}-${visit.start}`} units={units} framed={session} label={appName} play
                onApp={onApp ? (a, t) => { setFull(false); onApp(a, t) } : undefined} />
              <p className="fl-note mf-legend">{legend}</p>
            </div>
            {screen && (
              <aside className="mf-dialog-detail" aria-label="Màn hình đang chọn">
                <ScreenDetail screen={screen} visit={visit} onLine={i => { setFull(false); onLine(i) }} onRange={onRange ? r => { setFull(false); onRange(r) } : undefined} range={range} />
              </aside>
            )}
          </div>
        </FlowDialog>
      )}
    </section>
  )
}

/**
 * Width of the exported picture (px, drawn at 2x). A long flow gets a wider picture, so it comes out
 * about 16:10 instead of a thin strip that every viewer shrinks to fit: about 300 px of row per box,
 * 210 px per row, solved for height ≈ 0.6 × width; 1600 to 4800 px (9600 at 2x, under the 16384 px
 * a canvas may have).
 */
function exportWidth(boxes: number): number {
  return Math.round(Math.min(4800, Math.max(1600, Math.sqrt((boxes * 300 * 210) / 0.6))))
}

/**
 * Draws the flow off screen at a fixed width, with a title and where it came from, turns it into a PNG
 * (html-to-image, loaded only now) and downloads it.
 */
function FlowExport({ fileName, title, summary, source, legend, width, onDone, children }: {
  fileName: string
  width: number
  title: string
  summary: string
  source: string
  legend: string
  onDone: (error: string) => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let cancelled = false
    const node = ref.current
    if (!node) return
    ;(async () => {
      try {
        const { toPng } = await import('html-to-image')
        await document.fonts.ready
        const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#111113'
        // The copy sits off screen; the picture puts it back at 0,0
        const opts = { pixelRatio: 2, backgroundColor: bg, width: node.offsetWidth, height: node.offsetHeight, style: { position: 'static', left: '0', top: '0' } }
        let url: string
        try {
          url = await toPng(node, opts)
        } catch {
          url = await toPng(node, { ...opts, skipFonts: true }) // web fonts unreachable: system font
        }
        if (cancelled) return
        const a = document.createElement('a')
        a.href = url
        a.download = fileName
        a.click()
        onDone('')
      } catch (e) {
        if (!cancelled) onDone(`Không tạo được ảnh: ${e instanceof Error ? e.message : String(e)}`)
      }
    })()
    return () => { cancelled = true }
  }, [])
  return createPortal(
    <div ref={ref} className="mf-export" style={{ width }} aria-hidden="true">
      <div className="mf-export-head">
        <h2 className="fl-h2">{title}</h2>
        <p className="fl-muted">{summary}</p>
        <p className="fl-muted mf-export-source">{source}</p>
      </div>
      {children}
      <p className="fl-note mf-legend">{legend}</p>
    </div>,
    document.body,
  )
}

/** Rows shown in the panel; the rest open in the full-screen dialog */
const INLINE_ROWS = 3

/** Full-screen native dialog: Esc and the close button close it, the page behind does not scroll. */
function FlowDialog({ title, onClose, actions, children }: { title: string, onClose: () => void, actions?: ReactNode, children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialog.showModal()
    return () => { dialog.close(); document.body.style.overflow = overflow }
  }, [])
  return (
    <dialog ref={ref} className="mf-dialog" aria-labelledby="mf-dialog-title" onCancel={e => { e.preventDefault(); onClose() }}>
      <div className="mf-dialog-top">
        <h2 id="mf-dialog-title" className="fl-h2">{title}</h2>
        <div className="mf-actions">
          {actions}
          <button type="button" className="btn btn-outline btn-sm" onClick={onClose} autoFocus>Đóng (Esc)</button>
        </div>
      </div>
      {children}
    </dialog>
  )
}

/** The snake, packed to the width of its own box (measured, and again on resize). */
function MeasuredSnake(props: Omit<Parameters<typeof Snake>[0], 'width' | 'play'> & { play?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    // A few px of slack so rounding never pushes a row past the edge
    const fit = (w: number) => setWidth(Math.max(1, Math.floor(w) - 4))
    fit(el.getBoundingClientRect().width)
    const ro = new ResizeObserver(([e]) => fit(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return <div className="mf-scroll" ref={ref}>{width > 0 && <Snake {...props} width={width} play={props.play ?? false} />}</div>
}

/** The screen with the most going on, so the detail opens on something useful. */
function pickDefault(v: FlowVisit): FlowScreen | undefined {
  return [...v.screens].sort((a, b) => (b.clickCount * 3 + b.cnsCount + (b.snapshot ? 5 : 0)) - (a.clickCount * 3 + a.cnsCount + (a.snapshot ? 5 : 0)))[0]
}

/** One box of the flow (a screen, or where the user came from / went) and the arrow that leads into it. */
interface Unit { key: string, idx: number, appId?: string, time?: number, edge?: FlowEdge, node: ReactNode }

/** Sizes the CSS uses (.mf-card, .mf-end, .mf-edge, .mf-group): rows are packed with them. */
const CARD_W = 190
const EDGE_W = 108
const FRAME_W = 22

/** Hosts (login, splash, feedback wrapper): no flow of their own worth opening. */
const NOT_AN_APP = /^vn\.momo\.(compose-global|core)/

/** Fill each row up to the panel's width; the next box starts a new row. */
function packRows(units: Unit[], width: number, framed: boolean): Unit[][] {
  const rows: Unit[][] = []
  let row: Unit[] = []
  let used = 0
  for (const u of units) {
    const newFrame = framed && (!row.length || row[row.length - 1].appId !== u.appId)
    const add = (row.length ? EDGE_W : 0) + CARD_W + (newFrame ? FRAME_W : 0)
    if (row.length && used + add > width) {
      rows.push(row)
      row = [u]
      used = CARD_W + (framed ? FRAME_W : 0)
    } else {
      row.push(u)
      used += add
    }
  }
  if (row.length) rows.push(row)
  return rows
}

/** Boxes of one row that belong to the same app. */
function framesOf(row: Unit[]): Unit[][] {
  const out: Unit[][] = []
  for (const u of row) {
    const last = out[out.length - 1]
    if (last && last[0].appId === u.appId) last.push(u)
    else out.push([u])
  }
  return out
}

/**
 * Rows run left to right, then right to left, and so on: at the end of a row the arrow turns down
 * on that side, like a snake. Rows other than the last stretch their arrows to the full width, so
 * each turn sits right above the box it leads to.
 */
function Snake({ units, width, framed, play, label, onApp, maxRows, onMore }: {
  units: Unit[]
  width: number
  framed: boolean
  play: boolean
  label: (appId: string) => { text: string, colour: number }
  onApp?: (appId: string, at: number) => void
  /** Show only this many rows, with a button for the rest */
  maxRows?: number
  onMore?: () => void
}) {
  const packed = packRows(units, width, framed)
  const rows = maxRows ? packed.slice(0, maxRows) : packed
  const hidden = packed.slice(rows.length).reduce((n, r) => n + r.length, 0)
  return (
    <>
    <ol className="mf-snake" aria-label="Các bước, theo thời gian">
      {rows.map((row, r) => {
        const rev = r % 2 === 1
        const last = r === rows.length - 1
        // Inside a frame, every box but the first gets its arrow; at row level, every box but the row's first
        const items = (list: Unit[]) => list.map((u, k) => (
          <Fragment key={u.key}>
            {k > 0 && u.edge && <Edge edge={u.edge} />}
            <Step index={u.idx} play={play}>{u.node}</Step>
          </Fragment>
        ))
        return (
          <li key={row[0].key} className="mf-snake-row">
            {r > 0 && <Turn edge={row[0].edge} side={rev ? 'right' : 'left'} framed={framed} />}
            <div className={`mf-row-flow${rev ? ' is-rev' : ''}${last ? ' is-last' : ''}`}>
              {framed
                ? framesOf(row).map((f, k) => {
                  const lab = label(f[0].appId ?? '')
                  return (
                    <Fragment key={f[0].key}>
                      {k > 0 && f[0].edge && <Edge edge={f[0].edge} />}
                      <div className={`mf-group c${lab.colour}`} style={last ? undefined : { flexGrow: f.length - 1 }}>
                        <span className="mf-group-head">
                          {onApp && f[0].appId && !NOT_AN_APP.test(f[0].appId)
                            ? <button type="button" onClick={() => onApp(f[0].appId!, f[0].time ?? 0)} title="Xem luồng riêng của app này">{lab.text} ›</button>
                            : <span>{lab.text}</span>}
                        </span>
                        <div className="mf-frame-items">{items(f)}</div>
                      </div>
                    </Fragment>
                  )
                })
                : items(row)}
            </div>
          </li>
        )
      })}
    </ol>
    {hidden > 0 && (
      <div className="mf-more">
        <button type="button" className="btn btn-outline btn-sm" onClick={onMore}>Xem toàn bộ luồng · còn {hidden} bước ⛶</button>
      </div>
    )}
    </>
  )
}

function Edge({ edge }: { edge?: FlowEdge }) {
  return (
    <div className="mf-edge" role="img" aria-label={edge ? `${edge.via}, ${sec(edge.ms)}` : undefined}>
      <span className="mf-edge-top">{edge ? sec(edge.ms) : ''}</span>
      <span className="mf-arrow">
        <svg className="mf-arrow-line" aria-hidden="true"><line x1="0" y1="5" x2="100%" y2="5" stroke="currentColor" strokeWidth="2" strokeDasharray="6 6" /></svg>
        <svg className="mf-arrow-head" viewBox="0 0 8 10" aria-hidden="true"><path d="M0 1 L8 5 L0 9 Z" fill="currentColor" /></svg>
      </span>
      <span className="mf-edge-bottom" title={edge?.via}>{edge?.via}</span>
    </div>
  )
}

/** The arrow from the end of one row down to the start of the next, on the side where both are. */
function Turn({ edge, side, framed }: { edge?: FlowEdge, side: 'left' | 'right', framed: boolean }) {
  return (
    <div className={`mf-turn is-${side}`} role="img" aria-label={edge ? `${edge.via}, ${sec(edge.ms)}` : undefined}>
      <div className="mf-turn-arm" style={{ width: CARD_W + (framed ? FRAME_W : 0) }}>
        <span className="mf-turn-label"><strong>{edge ? sec(edge.ms) : ''}</strong>{edge?.via && <span>{edge.via}</span>}</span>
        <svg className="mf-turn-line" viewBox="0 0 10 44" aria-hidden="true">
          <line x1="5" y1="0" x2="5" y2="36" stroke="currentColor" strokeWidth="2" strokeDasharray="6 6" />
          <path d="M1 36 L5 44 L9 36 Z" fill="currentColor" />
        </svg>
        <span />
      </div>
    </div>
  )
}

function Step({ index, play, children }: { index: number, play: boolean, children: ReactNode }) {
  return <div className={`mf-step${play ? ' is-play' : ''}`} style={{ animationDelay: `${index * 0.15}s` }}>{children}</div>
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
