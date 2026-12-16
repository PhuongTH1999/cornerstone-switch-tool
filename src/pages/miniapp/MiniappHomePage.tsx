import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Icon, { type IconName } from '../../components/Icon'
import { FILE_IMPORT, useFilePicker } from '../../components/miniapp/LogImport'
import TeamPicker from '../../components/miniapp/TeamPicker'
import RangePicker from '../../components/miniapp/RangePicker'
import AiSetupHint from '../../components/miniapp/AiSetupHint'
import HelperNotice, { HelperLost } from '../../components/miniapp/HelperNotice'
import { isLinkCode } from '../../lib/helper/link'
import { useHelper } from '../../lib/helper/useHelper'
import { useFeedbackLog } from '../../context/FeedbackLogContext'
import { shortAppId } from '../../lib/feedbackLog/analyze'
import { debugApi, type DebugSession } from '../../lib/miniappDebug/api'
import { WebadminError, feedbackListLink, fetchStats, fetchStatus, fetchTeams, rangeBounds, rangeKey, rangeProblem, rangeText, saveTeams, savedTeams, teamsKey, todayChoice, vnDay, type RangeChoice, type StatsResult } from '../../lib/webadmin/client'
import { ENVS, ENV_LABEL, type CellTeam, type WebadminEnv } from '../../lib/webadmin/feedbackProxy'
import '../../styles/miniapp.scss'

const PREVIOUS: Record<RangeChoice['preset'], string> = { today: 'hôm qua', yesterday: 'hôm kia', '7d': '7 ngày trước đó', custom: 'kỳ trước cùng số ngày' }
/** Label, the period before it, and the text after "Feedback"/"nào" */
const rangeInfo = (r: RangeChoice) => ({
  label: rangeText(r),
  previous: PREVIOUS[r.preset],
  inline: r.preset === 'custom' ? (r.fromDay === r.toDay ? `ngày ${rangeText(r)}` : `từ ${rangeText(r)}`) : rangeText(r).toLowerCase(),
})

/** Error groups listed by name; the rest are summed into "Khác" */
const GROUPS_SHOWN = 4

type CliState = { kind: 'checking' } | { kind: 'web' } | { kind: 'missing' } | { kind: 'login' } | { kind: 'error', message: string } | { kind: 'ok' }
interface Loaded { key: string, data: StatsResult, at: number }

// Kept while the page is open, so coming back to the home shows the last numbers at once
const cache = new Map<string, Loaded>()
const remembered: { env: WebadminEnv | null, range: RangeChoice | null } = { env: null, range: null }

const num = (n: number) => n.toLocaleString('vi-VN')
const clock = (ms: number) => new Date(ms).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' })

/**
 * Miniapp home: today's feedback in numbers (through the local Webadmin CLI), the error codes that come
 * up most, and shortcuts into the tools. On the hosted site the CLI is reached through App Hub Helper; until it is connected only the shortcuts show.
 */
export default function MiniappHomePage() {
  const today = vnDay(Date.now())
  const [cli, setCli] = useState<CliState>({ kind: 'checking' })
  const [env, setEnv] = useState<WebadminEnv | null>(remembered.env)
  const [range, setRange] = useState<RangeChoice>(() => remembered.range ?? todayChoice(today))
  const problem = rangeProblem(range, today)
  const rk = rangeKey(range)
  const [teams, setTeams] = useState<CellTeam[] | null>(null)
  // [] = every mini app; null until the teams are known (first visit: the CLI's active team)
  const [chosen, setChosenState] = useState<string[] | null>(savedTeams)
  const setChosen = (t: string[]) => { setChosenState(t); saveTeams(t) }
  const team = chosen === null ? null : teamsKey(chosen)
  const [stats, setStats] = useState<Loaded | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sessions, setSessions] = useState<DebugSession[] | null>(null)
  const request = useRef(0)
  const { epoch } = useHelper()

  useEffect(() => {
    let cancelled = false
    debugApi.list().then(list => { if (!cancelled) setSessions(list) }, () => { if (!cancelled) setSessions([]) })
    return () => { cancelled = true }
  }, [])

  const checkCli = useCallback(async () => {
    setCli({ kind: 'checking' })
    setError('')
    try {
      const s = await fetchStatus()
      if (!s) return setCli({ kind: 'web' })
      if (!s.installed) return setCli({ kind: 'missing' })
      // An expired token is refreshed by the next data call; only "never logged in" needs the user
      if (!s.loggedIn && !s.expired) return setCli({ kind: 'login' })
      setEnv(e => e ?? s.env ?? 'production')
      const list = await fetchTeams().catch(() => [] as CellTeam[])
      setTeams(list)
      setChosenState(t => {
        if (t !== null) return t
        const active = list.find(x => x.active)?.key
        return active ? [active] : []
      })
      setCli({ kind: 'ok' })
    } catch (err) {
      setCli({ kind: 'error', message: err instanceof Error ? err.message : 'Không kiểm tra được Webadmin CLI.' })
    }
  }, [])

  // Again when the helper is connected or comes back
  useEffect(() => { void checkCli() }, [checkCli, epoch])

  const loadStats = useCallback(async (force: boolean) => {
    if (!env || team === null || problem) return
    const key = `${env}|${team}|${rk}|${today}`
    const hit = cache.get(key)
    if (hit && !force) { setStats(hit); setError(''); return }
    const id = ++request.current
    setBusy(true)
    setError('')
    try {
      const { from, to } = rangeBounds(range, today)
      const entry = { key, data: await fetchStats(env, from, to, chosen ?? [], force), at: Date.now() }
      cache.set(key, entry)
      if (id === request.current) setStats(entry)
    } catch (err) {
      if (id !== request.current) return
      if (err instanceof WebadminError && err.code === 'not_logged_in') setCli({ kind: 'login' })
      // HelperLost says it above the numbers
      if (err instanceof WebadminError && isLinkCode(err.code)) return
      setError(err instanceof Error ? err.message : 'Không đếm được feedback.')
    } finally {
      if (id === request.current) setBusy(false)
    }
  // `team` is the sorted key of `chosen`: it changes exactly when the choice does
  }, [env, team, rk, problem, today])

  useEffect(() => {
    remembered.env = env
    remembered.range = range
    if (cli.kind === 'ok') void loadStats(false)
  }, [cli.kind, env, team, rk, loadStats])

  // Only numbers for exactly the filters on screen; while a new count runs the tiles show —
  const shown = stats && stats.key === `${env}|${team}|${rk}|${today}` ? stats.data : null
  const names = (chosen ?? []).map(k => teams?.find(t => t.key === k)?.name ?? k)
  const teamText = names.length === 0 ? 'tất cả mini app' : `${names.length === 1 ? `team ${names[0]}` : `${names.length} team`}${shown?.teamApps !== undefined ? ` (${shown.teamApps} mini app)` : ''}`
  const info = rangeInfo(range)
  const dayText = range.preset === 'today' || range.preset === 'yesterday' ? ` ${(range.preset === 'today' ? today : vnDay(Date.now() - 864e5)).split('-').reverse().slice(0, 2).join('/')}` : ''

  return (
    <main className="page mh-page">
      <header className="mh-head">
        <div>
          <h1 className="page-title">Miniapp</h1>
          <p className="mh-sub">
            {cli.kind === 'ok' && env
              ? <>{info.label}{dayText} · {ENV_LABEL[env]} · {teamText}{shown && stats ? ` · cập nhật ${clock(stats.at)}` : ''}</>
              : 'Debug log trực tiếp và log feedback của mini app.'}
          </p>
        </div>
        {cli.kind === 'ok' && env && (
          <div className="mh-controls">
            <TeamPicker teams={teams} value={chosen ?? []} onChange={setChosen} />
            <label className="sr-only" htmlFor="mh-env">Môi trường</label>
            <select id="mh-env" value={env} onChange={e => setEnv(e.target.value as WebadminEnv)} disabled={busy}>
              {ENVS.map(v => <option key={v} value={v}>{ENV_LABEL[v]}</option>)}
            </select>
            <RangePicker value={range} onChange={setRange} today={today} disabled={busy} />
            <button type="button" className="btn btn-outline" onClick={() => void loadStats(true)} disabled={busy}>
              <Icon name="history" size={16} />{busy ? 'Đang đếm…' : 'Làm mới'}
            </button>
          </div>
        )}
      </header>

      <CliNotice cli={cli} onRetry={() => void checkCli()} />
      {cli.kind !== 'web' && cli.kind !== 'checking' && <HelperLost />}
      {cli.kind === 'ok' && env && (
        <Stats env={env} teams={chosen ?? []} range={range} stats={shown} busy={busy} error={error} sessions={sessions} onRetry={() => void loadStats(true)} />
      )}
      {cli.kind !== 'ok' && cli.kind !== 'checking' && (
        <p className="mh-note">Số đang mở: <Link to="/miniapp/debug">{sessions === null ? '…' : sessions.length} phiên debug</Link>.</p>
      )}

      <Shortcuts sessions={sessions} />
    </main>
  )
}

/** Why there are no numbers, when there are none */
function CliNotice({ cli, onRetry }: { cli: CliState, onRetry: () => void }) {
  if (cli.kind === 'checking') return <p className="mh-note" role="status">Đang kiểm tra Webadmin CLI trên máy bạn…</p>
  if (cli.kind === 'web') return <HelperNotice what="xem số liệu feedback" />
  if (cli.kind === 'missing') return <><p className="notice">Chưa cài Webadmin CLI nên chưa có số liệu feedback. <Link to="/miniapp/feedback">Hoặc tự cài theo hướng dẫn ở Log feedback</Link>.</p><AiSetupHint /></>
  if (cli.kind === 'login') return (
    <>
      <div className="notice notice-warning mh-login" role="alert">
        <span><strong>Cần đăng nhập Webadmin.</strong> Chạy <code>webadmin login</code> trong terminal, xong bấm Thử lại.</span>
        <button type="button" className="btn btn-outline btn-sm" onClick={onRetry}>Thử lại</button>
      </div>
      <AiSetupHint />
    </>
  )
  if (cli.kind === 'error') return (
    <div className="notice notice-danger mh-login" role="alert">
      <span>{cli.message}</span>
      <button type="button" className="btn btn-outline btn-sm" onClick={onRetry}>Thử lại</button>
    </div>
  )
  return null
}

interface StatsProps { env: WebadminEnv, teams: string[], range: RangeChoice, stats: StatsResult | null, busy: boolean, error: string, sessions: DebugSession[] | null, onRetry: () => void }

function Stats({ env, teams, range, stats, busy, error, sessions, onRetry }: StatsProps) {
  const info = rangeInfo(range)
  const list = (extra: { kind?: string, search?: string, apps?: string[] } = {}) => feedbackListLink({ env, range: range.preset, fromDay: range.fromDay, toDay: range.toDay, teams, ...extra })
  const value = (n: number | undefined) => (n === undefined ? '—' : num(n))
  const pct = stats && stats.counted ? Math.round((stats.auto / stats.counted) * 100) : 0
  const named = stats?.groups.slice(0, GROUPS_SHOWN) ?? []
  const rest = stats?.groups.slice(GROUPS_SHOWN) ?? []
  const restCount = rest.reduce((sum, g) => sum + g.count, 0) + (stats?.autoWithoutCode ?? 0)
  const top = Math.max(1, ...named.map(g => g.count), restCount)

  return (
    <>
      {error && (
        <div className="notice notice-danger mh-login" role="alert">
          <span>{error}</span>
          <button type="button" className="btn btn-outline btn-sm" onClick={onRetry}>Thử lại</button>
        </div>
      )}

      <div className="mh-kpis" aria-busy={busy}>
        <Kpi to={list()} label={`Feedback ${info.inline}`} value={value(stats?.total)} note={stats ? `${info.previous} ${num(stats.previousTotal)}` : 'Đang đếm…'} />
        <Kpi to={list({ kind: 'auto' })} label="Lỗi tự gửi" value={value(stats?.auto)} tone={stats?.auto ? 'danger' : undefined} note={stats ? `${pct}% · app tự báo, người dùng không viết` : ' '} />
        <Kpi to={list({ kind: 'user' })} label="Người dùng viết" value={value(stats?.user)} note={stats ? 'người dùng tự gõ nội dung góp ý · bấm để xem' : ' '} />
        <Kpi to="/miniapp/debug" label="Phiên debug đang mở" value={sessions === null ? '—' : num(sessions.length)} note="tự hết hạn sau 4 giờ" />
      </div>
      {stats?.partial && (
        <p className="mh-note">Khoảng này có hơn 10.000 feedback: số liệu chỉ tính trên 10.000 feedback mới nhất.</p>
      )}

      <div className="mh-grid">
        <section className="panel mh-panel" aria-labelledby="mh-groups-h">
          <div className="mh-panel-head">
            <h2 id="mh-groups-h">Nhóm lỗi nhiều nhất</h2>
            <Link to={list({ kind: 'auto' })}>Xem tất cả →</Link>
          </div>
          <p className="mh-panel-lead">Gom theo mã đầu dòng của lỗi tự gửi. Bấm một nhóm để mở danh sách đã lọc.</p>
          {!stats ? <p className="mh-empty">{busy ? 'Đang đếm…' : '—'}</p>
            : named.length === 0 ? <p className="mh-empty">Không có lỗi tự gửi nào {info.inline}.</p>
              : (
                <ul className="mh-groups">
                  {named.map(g => (
                    <li key={g.code}>
                      <Link to={list({ kind: 'auto', search: g.search })} title="Nghĩa của mã chưa có trong tài liệu Webadmin; bấm để xem các feedback">
                        <code className="mh-code">{g.code}</code>
                        <span className="mh-group-text">
                          <span className="mh-group-label">{g.label}{g.variants > 1 && <span className="mh-muted"> · +{g.variants - 1} kiểu khác</span>}</span>
                          <span className="mh-bar" aria-hidden="true"><span style={{ width: `${(g.count / top) * 100}%` }} /></span>
                        </span>
                        <strong className="mh-count">{num(g.count)}</strong>
                      </Link>
                    </li>
                  ))}
                  {restCount > 0 && (
                    <li>
                      <Link to={list({ kind: 'auto' })}>
                        <code className="mh-code">Khác</code>
                        <span className="mh-group-text">
                          <span className="mh-group-label">{rest.length ? `${rest.length} nhóm còn lại` : ''}{rest.length && stats.autoWithoutCode ? ' · ' : ''}{stats.autoWithoutCode ? `${stats.autoWithoutCode} lỗi không có mã` : ''}</span>
                          <span className="mh-bar" aria-hidden="true"><span style={{ width: `${(restCount / top) * 100}%` }} /></span>
                        </span>
                        <strong className="mh-count">{num(restCount)}</strong>
                      </Link>
                    </li>
                  )}
                </ul>
              )}
        </section>

        <section className="panel mh-panel" aria-labelledby="mh-apps-h">
          <div className="mh-panel-head"><h2 id="mh-apps-h">Mini app nhiều feedback</h2></div>
          {!stats ? <p className="mh-empty">{busy ? 'Đang đếm…' : '—'}</p>
            : stats.apps.length === 0 ? <p className="mh-empty">Chưa có feedback nào.</p>
              : (
                <ul className="mh-apps">
                  {stats.apps.map(a => (
                    <li key={a.appId}><Link to={list({ apps: [a.appId.toLowerCase().replace(/^vn\.momo\./, '')] })}><code>{a.appId}</code><strong>{num(a.count)}</strong></Link></li>
                  ))}
                </ul>
              )}
        </section>
      </div>
    </>
  )
}

function Kpi({ to, label, value, note, tone }: { to?: string, label: string, value: string, note: string, tone?: 'danger' }) {
  const body = <>
    <span className="mh-kpi-label">{label}</span>
    <span className={`mh-kpi-value${tone ? ` is-${tone}` : ''}`}>{value}</span>
    <span className="mh-kpi-note">{note}</span>
  </>
  return to ? <Link to={to} className="panel mh-kpi is-link">{body}</Link> : <div className="panel mh-kpi">{body}</div>
}

/** Three ways in: carry on with the open log, debug a mini app, load a file */
function Shortcuts({ sessions }: { sessions: DebugSession[] | null }) {
  const navigate = useNavigate()
  const { log, load, loading, error } = useFeedbackLog()
  const picker = useFilePicker(() => navigate('/miniapp/feedback'))
  const [over, setOver] = useState(false)

  const onDrop = async (event: DragEvent) => {
    event.preventDefault()
    setOver(false)
    const file = event.dataTransfer.files?.[0]
    if (!file) return
    await load(file)
    navigate('/miniapp/feedback')
  }

  const autoId = log?.origin ? /#(\d+)/.exec(log.origin)?.[1] : undefined
  const fbApp = log?.overview.feedback?.miniAppId
  const latest = sessions?.[0]

  return (
    <nav className="mh-shortcuts" aria-label="Lối tắt">
      {picker.element}
      {log
        ? <Shortcut to="/miniapp/feedback" icon="docs" tone="brand" title={autoId ? `Tiếp tục xem #${autoId}` : 'Tiếp tục xem file log'} text={[fbApp && shortAppId(fbApp), `${log.overview.issues.length} vấn đề`].filter(Boolean).join(' · ')} />
        : <Shortcut to="/miniapp/feedback" icon="docs" tone="brand" title="Mở Log feedback" text="Danh sách feedback, mở log từng cái" />}
      {latest
        ? <Shortcut to={`/miniapp/debug?session=${encodeURIComponent(latest.code)}`} icon="bolt" tone="info" title={`Mở lại phiên ${latest.code}`} text={`${sessions!.length} phiên đang mở`} />
        : <Shortcut to="/miniapp/debug?start=new" icon="bolt" tone="info" title="Tạo phiên debug" text="Xem log mini app trực tiếp" />}
      {FILE_IMPORT && <button
        type="button"
        className={`panel mh-shortcut${over ? ' is-over' : ''}`}
        onClick={picker.open}
        disabled={loading}
        onDragOver={event => { event.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)}
        onDrop={event => { void onDrop(event) }}
      >
        <ShortcutBody icon="docs" tone="muted" title="Nạp file log .yml" text={error ? <span className="mh-error">{error}</span> : loading ? 'Đang đọc file…' : 'Bấm để chọn, hoặc kéo file thả vào đây'} />
      </button>}
    </nav>
  )
}

type Tone = 'brand' | 'info' | 'muted'

function Shortcut({ to, ...body }: { to: string, icon: IconName, tone: Tone, title: string, text: ReactNode }) {
  return <Link to={to} className="panel mh-shortcut"><ShortcutBody {...body} /></Link>
}

function ShortcutBody({ icon, tone, title, text }: { icon: IconName, tone: Tone, title: string, text: ReactNode }) {
  return <>
    <span className={`mh-shortcut-icon is-${tone}`}><Icon name={icon} size={18} /></span>
    <span className="mh-shortcut-text"><strong>{title}</strong><span>{text}</span></span>
    <Icon name="chevron" size={16} className="mh-shortcut-chevron" />
  </>
}
