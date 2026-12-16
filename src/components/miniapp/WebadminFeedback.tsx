import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useFeedbackLog } from '../../context/FeedbackLogContext'
import TeamPicker from './TeamPicker'
import AppPicker, { type AppCatalog } from './AppPicker'
import AiSetupHint from './AiSetupHint'
import HelperNotice, { HelperLost } from './HelperNotice'
import { isLinkCode } from '../../lib/helper/link'
import { useHelper } from '../../lib/helper/useHelper'
import { ENVS, ENV_LABEL, MAX_PAGE_SIZE, SCAN_MAX_APPS, type CellTeam, type CliStatus, type FeedbackList, type WebadminEnv } from '../../lib/webadmin/feedbackProxy'
import { WebadminError, addDays, fetchApps, fetchFeedback, fetchLog, fetchStatus, fetchTeams, saveTeams, savedTeams, vnClock, vnDay, vnRange, type ListLink } from '../../lib/webadmin/client'

const PAGE_SIZE = 50
const SOURCES = ['feedback', 'navigation', 'background', 'screenshot', 'change_phone', 'fund', 'non-token', 'email_payment_sdk']
const PRESETS = [
  { id: 'today', label: 'Hôm nay' },
  { id: 'yesterday', label: 'Hôm qua' },
  { id: '7d', label: '7 ngày qua' },
  { id: 'custom', label: 'Tự chọn ngày' },
] as const
type Preset = typeof PRESETS[number]['id']

interface Filters { env: WebadminEnv | null, teams: string[], kind: string, preset: Preset, fromDay: string, toDay: string, apps: string[], source: string, search: string }

type StatusState = { kind: 'checking' } | { kind: 'web' } | { kind: 'error', message: string } | { kind: 'ok', status: CliStatus }

// Kept for the whole visit (memory only), so closing a log brings back the same list.
const memory: { filters: Filters | null, list: (FeedbackList & { partial?: boolean }) | null, listEnv: WebadminEnv | null, opened: Set<string> } = { filters: null, list: null, listEnv: null, opened: new Set() }

function rangeOf(f: Filters, today: string): { from: number, to: number } {
  if (f.preset === 'today') return vnRange(today, today)
  if (f.preset === 'yesterday') { const y = addDays(today, -1); return vnRange(y, y) }
  if (f.preset === '7d') return vnRange(addDays(today, -6), today)
  return vnRange(f.fromDay, f.toDay)
}

const rangeLabel = (f: Filters) =>
  f.preset === 'today' ? 'hôm nay' : f.preset === 'yesterday' ? 'hôm qua' : f.preset === '7d' ? '7 ngày qua'
    : f.fromDay === f.toDay ? `ngày ${f.fromDay.split('-').reverse().join('/')}` : `${f.fromDay.split('-').reverse().join('/')} – ${f.toDay.split('-').reverse().join('/')}`

/** Lists feedback straight from Webadmin through the local CLI proxy and opens a row's log in the analysis tabs. */
export default function WebadminFeedback({ onUseFile, onAvailability, link }: { onUseFile?: () => void, onAvailability?: (available: boolean) => void, link?: ListLink | null }) {
  const { loadText } = useFeedbackLog()
  const { epoch } = useHelper()
  const today = vnDay(Date.now())
  const [status, setStatus] = useState<StatusState>({ kind: 'checking' })
  // A link from the Miniapp home (an error group, a mini app) sets the filters and loads them
  const [filters, setFilters] = useState<Filters>(() => {
    const base = memory.filters ?? { env: null, teams: savedTeams() ?? [], kind: '', preset: 'today', fromDay: today, toDay: today, apps: [], source: '', search: '' }
    return link ? { ...base, env: link.env, teams: link.teams ?? [], kind: link.kind ?? '', preset: link.range, fromDay: link.fromDay ?? base.fromDay, toDay: link.toDay ?? base.toDay, apps: link.apps ?? [], source: link.source ?? '', search: link.search ?? '' } : base
  })
  const [list, setList] = useState<(FeedbackList & { partial?: boolean }) | null>(memory.list)
  const [teams, setTeams] = useState<CellTeam[] | null>(null)
  const [catalog, setCatalog] = useState<AppCatalog | null>(null)
  const [listEnv, setListEnv] = useState<WebadminEnv | null>(memory.listEnv)
  const [page, setPage] = useState(memory.list?.page ?? 1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [rowState, setRowState] = useState<Record<string, { loading?: boolean, error?: string }>>({})
  const [needLogin, setNeedLogin] = useState(false)
  const autoLoaded = useRef(memory.list !== null && !link)

  useEffect(() => { memory.filters = filters; saveTeams(filters.teams) }, [filters])

  const check = useCallback(async () => {
    setStatus({ kind: 'checking' })
    try {
      const s = await fetchStatus()
      if (!s) { setStatus({ kind: 'web' }); onAvailability?.(false); return }
      setStatus({ kind: 'ok', status: s })
      setNeedLogin(!s.loggedIn && !s.expired)
      onAvailability?.(s.installed)
      setFilters(f => (f.env ? f : { ...f, env: s.env ?? 'production' }))
      if (s.installed) fetchTeams().then(setTeams, () => setTeams([]))
    } catch (err) {
      setStatus({ kind: 'error', message: err instanceof Error ? err.message : 'Không kiểm tra được Webadmin CLI.' })
      onAvailability?.(false)
    }
  }, [onAvailability])

  // Again when the helper is connected or comes back
  useEffect(() => { void check() }, [check, epoch])

  const load = useCallback(async (f: Filters, pageNo: number) => {
    if (!f.env) return
    const { from, to } = rangeOf(f, today)
    if (!(to > from)) { setError('Ngày kết thúc phải từ ngày bắt đầu trở đi.'); return }
    setBusy(true)
    setError('')
    try {
      const result = await fetchFeedback({ env: f.env, from, to, page: pageNo, limit: PAGE_SIZE, apps: f.apps ?? [], source: f.source, search: f.search, teams: f.teams, kind: f.kind })
      setList(result); setListEnv(result.env); setPage(result.page || pageNo)
      memory.list = result; memory.listEnv = result.env
      setNeedLogin(false)
    } catch (err) {
      if (err instanceof WebadminError && err.code === 'not_logged_in') setNeedLogin(true)
      if (err instanceof WebadminError && err.code === 'cli_missing') void check()
      // HelperLost says it above the list; the first list loads once the helper is back
      if (err instanceof WebadminError && isLinkCode(err.code)) { if (!memory.list) autoLoaded.current = false; return }
      setError(err instanceof Error ? err.message : 'Không lấy được feedback.')
    } finally {
      setBusy(false)
    }
  }, [today, check])

  // Every mini app with its team, for the Mini app picker (once the CLI works; cached on the proxy)
  useEffect(() => {
    if (status.kind !== 'ok' || !filters.env) return
    let cancelled = false
    fetchApps(filters.env).then(c => { if (!cancelled) setCatalog(c) }, () => { if (!cancelled) setCatalog({ teams: [], apps: [] }) })
    return () => { cancelled = true }
  }, [status.kind, filters.env])

  // First visit with a working CLI: show today's feedback without a click.
  useEffect(() => {
    if (autoLoaded.current || status.kind !== 'ok' || !status.status.installed || !status.status.loggedIn || !filters.env) return
    autoLoaded.current = true
    void load(filters, 1)
  }, [status, filters, load])

  const openLog = async (autoId: string) => {
    if (!listEnv) return
    setRowState(s => ({ ...s, [autoId]: { loading: true } }))
    try {
      const res = await fetchLog(listEnv, autoId)
      memory.opened.add(autoId)
      setRowState(s => ({ ...s, [autoId]: {} }))
      await loadText(res.text, res.fileName, `Webadmin · ${ENV_LABEL[res.env]} · #${autoId}`, res.detail, res.masked)
      window.scrollTo({ top: 0 })
    } catch (err) {
      if (err instanceof WebadminError && err.code === 'not_logged_in') setNeedLogin(true)
      setRowState(s => ({ ...s, [autoId]: { error: err instanceof Error ? err.message : 'Không mở được log.' } }))
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void load(filters, 1)
  }

  if (status.kind === 'checking') return <div className="panel wa-bar" role="status">Đang kiểm tra Webadmin CLI trên máy bạn…</div>
  if (status.kind === 'web') return (
    <div className="fl-stack">
      <HelperNotice what="lấy feedback từ Webadmin" />
      {onUseFile && <div className="wa-state-actions"><button type="button" className="btn btn-outline" onClick={onUseFile}>Chuyển sang Nạp file log</button></div>}
    </div>
  )
  if (status.kind === 'error') return <StateCard title="Không kiểm tra được Webadmin CLI" onRetry={check} onUseFile={onUseFile}><p>{status.message}</p></StateCard>
  if (!status.status.installed) return <StateCard title="Chưa cài Webadmin CLI" onRetry={check} onUseFile={onUseFile}>
    <AiSetupHint />
    <p>Hoặc tự cài một lần trên máy bạn, chạy <code>webadmin login</code>, rồi bấm Kiểm tra lại.</p>
    <pre className="wa-cmd">npm i -g @momo-platform/webadmin-cli</pre>
    <p><a href="https://adminapp.momocdn.net/cli" target="_blank" rel="noreferrer">Hướng dẫn cài (trang Webadmin CLI)</a></p>
  </StateCard>

  const env = filters.env ?? 'production'
  const totalPages = list ? Math.max(1, Math.ceil(list.total / PAGE_SIZE)) : 1

  return (
    <div className="fl-stack">
      <HelperLost />
      {/* Nothing to say while connected; only a missing or expired login needs the user */}
      {needLogin && (
        <div className="notice notice-warning wa-login" role="alert">
          <p><strong>Cần đăng nhập Webadmin.</strong> Chạy lệnh dưới trong terminal; trình duyệt sẽ mở trang SSO MoMo. Xong thì bấm Kiểm tra lại.</p>
          <pre className="wa-cmd">webadmin login</pre>
          <button type="button" className="btn btn-outline btn-sm" onClick={check}>Kiểm tra lại</button>
        </div>
      )}
      {needLogin && <AiSetupHint />}

      <form className="panel wa-filters" onSubmit={submit} aria-label="Bộ lọc feedback">
        <div className="wa-field">
          <label htmlFor="wa-env">Môi trường</label>
          <select id="wa-env" value={env} onChange={e => setFilters(f => ({ ...f, env: e.target.value as WebadminEnv }))}>
            {ENVS.map(v => <option key={v} value={v}>{ENV_LABEL[v]}</option>)}
          </select>
        </div>
        <TeamPicker label="Cell team" teams={teams} value={filters.teams} onChange={teams => setFilters(f => ({ ...f, teams }))} />
        <div className="wa-field">
          <label htmlFor="wa-range">Thời gian</label>
          <select id="wa-range" value={filters.preset} onChange={e => setFilters(f => ({ ...f, preset: e.target.value as Preset }))}>
            {PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </div>
        {filters.preset === 'custom' && (
          <>
            <div className="wa-field">
              <label htmlFor="wa-from">Từ ngày</label>
              <input id="wa-from" type="date" value={filters.fromDay} max={today} onChange={e => setFilters(f => ({ ...f, fromDay: e.target.value || f.fromDay }))} />
            </div>
            <div className="wa-field">
              <label htmlFor="wa-to">Đến ngày</label>
              <input id="wa-to" type="date" value={filters.toDay} max={today} onChange={e => setFilters(f => ({ ...f, toDay: e.target.value || f.toDay }))} />
            </div>
          </>
        )}
        <AppPicker catalog={catalog} value={filters.apps ?? []} onChange={apps => setFilters(f => ({ ...f, apps }))} max={SCAN_MAX_APPS} emptyMeansAll />
        <div className="wa-field">
          <label htmlFor="wa-kind">Loại</label>
          <select id="wa-kind" value={filters.kind} onChange={e => setFilters(f => ({ ...f, kind: e.target.value }))}>
            <option value="">Tất cả</option>
            <option value="user">Người dùng viết</option>
            <option value="auto">Lỗi tự gửi</option>
          </select>
        </div>
        <div className="wa-field">
          <label htmlFor="wa-src">Nguồn</label>
          <select id="wa-src" value={filters.source} onChange={e => setFilters(f => ({ ...f, source: e.target.value }))}>
            <option value="">Tất cả</option>
            {SOURCES.map(v => <option key={v} value={v}>{v}</option>)}
          </select>
        </div>
        <div className="wa-field wa-field-grow">
          <label htmlFor="wa-q">Tìm trong nội dung, autoId, feature code</label>
          <input id="wa-q" type="search" value={filters.search} placeholder="vd: hoàn tiền, cashback_home" onChange={e => setFilters(f => ({ ...f, search: e.target.value }))} />
        </div>
        <button type="submit" className="btn btn-primary wa-submit" disabled={busy}>{busy ? 'Đang lấy…' : 'Lấy feedback'}</button>
        <p className="fl-muted wa-hint">Đổi môi trường ở đây cũng đổi cho lệnh <code>webadmin</code> trong terminal của bạn. Theo tài liệu CLI, Staging và Production đọc chung kho feedback; UAT là kho riêng.{onUseFile && <> Có sẵn file log? <button type="button" className="wa-link" onClick={onUseFile}>Nạp file .yml</button></>}</p>
      </form>

      {error && <p className="notice notice-danger" role="alert">{error}</p>}

      {list && (
        <section className="panel wa-list" aria-labelledby="wa-list-h">
          <div className="wa-list-head">
            <h2 id="wa-list-h" className="fl-h2">{list.total.toLocaleString('vi-VN')} feedback {rangeLabel(filters)}{listEnv ? ` · ${ENV_LABEL[listEnv]}` : ''}</h2>
            <span className="fl-muted">Bấm Mở log để phân tích ở Tổng quan / Xem log / Cornerstone như khi nạp file.</span>
          </div>
          {list.partial && <p className="fl-muted">Khoảng này có hơn 10.000 feedback: danh sách lọc theo team hoặc loại chỉ xét 10.000 feedback mới nhất.</p>}
          {list.rows.length === 0 ? <p className="fl-empty">Không có feedback nào khớp bộ lọc.</p> : (
            <div className="wa-table-wrap">
              <table className="wa-table">
                <thead>
                  <tr>
                    <th scope="col" style={{ width: '8%' }}>Giờ</th>
                    <th scope="col" style={{ width: '22%' }}>Mini app · feature</th>
                    <th scope="col" style={{ width: '44%' }}>Người dùng viết</th>
                    <th scope="col" style={{ width: '11%' }}>Thiết bị · App</th>
                    <th scope="col" style={{ width: '15%' }}>Log</th>
                  </tr>
                </thead>
                <tbody>
                  {list.rows.map(r => {
                    const st = rowState[r.autoId] ?? {}
                    return (
                      <tr key={r.autoId}>
                        <td className="wa-num" title={`autoId ${r.autoId}`}>{vnClock(r.time, today)}</td>
                        <td><div className="wa-strong">{r.miniAppId || '—'}</div>{r.featureCode && <code className="fl-muted">{r.featureCode}</code>}</td>
                        <td><div className="wa-text">{r.text || <span className="fl-muted">(không có nội dung)</span>}</div>{r.source && <div className="fl-muted">nguồn: {r.source}</div>}</td>
                        <td><div>{r.deviceOs === 'IOS' ? 'iOS' : r.deviceOs === 'ANDROID' ? 'Android' : r.deviceOs || '—'}</div><div className="fl-muted">{r.appCode}</div></td>
                        <td>
                          {st.loading ? <span className="wa-loading" role="status"><span className="wa-spin" aria-hidden="true" />Đang tải log…</span> : (
                            <div className="wa-logcell">
                              <button type="button" className={`btn btn-sm ${memory.opened.has(r.autoId) ? 'btn-outline' : 'btn-primary'}`} onClick={() => void openLog(r.autoId)}>
                                {memory.opened.has(r.autoId) ? 'Mở lại' : 'Mở log'}
                              </button>
                              {st.error && <span className="wa-row-error">{st.error}</span>}
                            </div>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {list.total > PAGE_SIZE && (
            <div className="wa-pager">
              <span className="fl-muted">Trang {page} / {totalPages} · {PAGE_SIZE} dòng mỗi trang (tối đa {MAX_PAGE_SIZE})</span>
              <span className="wa-pager-btns">
                <button type="button" className="btn btn-outline btn-sm" disabled={busy || page <= 1} onClick={() => void load(filters, page - 1)}>Trang trước</button>
                <button type="button" className="btn btn-outline btn-sm" disabled={busy || page >= totalPages} onClick={() => void load(filters, page + 1)}>Trang sau</button>
              </span>
            </div>
          )}
        </section>
      )}
    </div>
  )
}

function StateCard({ title, children, onRetry, onUseFile }: { title: string, children: ReactNode, onRetry?: () => void, onUseFile?: () => void }) {
  return (
    <section className="panel wa-state" aria-label={title}>
      <h2 className="wa-state-title"><span className="wa-dot is-warn" aria-hidden="true" />{title}</h2>
      {children}
      <div className="wa-state-actions">
        {onRetry && <button type="button" className="btn btn-outline" onClick={onRetry}>Kiểm tra lại</button>}
        {onUseFile && <button type="button" className="btn btn-outline" onClick={onUseFile}>Chuyển sang Nạp file log</button>}
      </div>
    </section>
  )
}
