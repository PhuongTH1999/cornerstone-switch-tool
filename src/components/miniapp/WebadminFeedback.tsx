import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useFeedbackLog } from '../../context/FeedbackLogContext'
import { ENVS, ENV_LABEL, MAX_PAGE_SIZE, type CliStatus, type FeedbackList, type WebadminEnv } from '../../lib/webadmin/feedbackProxy'
import { WebadminError, addDays, fetchFeedback, fetchLog, fetchStatus, vnClock, vnDay, vnRange } from '../../lib/webadmin/client'

const PAGE_SIZE = 50
const SOURCES = ['feedback', 'navigation', 'background', 'screenshot', 'change_phone', 'fund', 'non-token', 'email_payment_sdk']
const PRESETS = [
  { id: 'today', label: 'Hôm nay' },
  { id: 'yesterday', label: 'Hôm qua' },
  { id: '7d', label: '7 ngày qua' },
  { id: 'custom', label: 'Tự chọn ngày' },
] as const
type Preset = typeof PRESETS[number]['id']

interface Filters { env: WebadminEnv | null, preset: Preset, fromDay: string, toDay: string, appId: string, source: string, search: string }

type StatusState = { kind: 'checking' } | { kind: 'web' } | { kind: 'error', message: string } | { kind: 'ok', status: CliStatus }

// Kept for the whole visit (memory only), so closing a log brings back the same list.
const memory: { filters: Filters | null, list: FeedbackList | null, listEnv: WebadminEnv | null, opened: Set<string> } = { filters: null, list: null, listEnv: null, opened: new Set() }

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
export default function WebadminFeedback({ onUseFile, onAvailability }: { onUseFile: () => void, onAvailability?: (available: boolean) => void }) {
  const { loadText } = useFeedbackLog()
  const today = vnDay(Date.now())
  const [status, setStatus] = useState<StatusState>({ kind: 'checking' })
  const [filters, setFilters] = useState<Filters>(() => memory.filters ?? { env: null, preset: 'today', fromDay: today, toDay: today, appId: '', source: '', search: '' })
  const [list, setList] = useState<FeedbackList | null>(memory.list)
  const [listEnv, setListEnv] = useState<WebadminEnv | null>(memory.listEnv)
  const [page, setPage] = useState(memory.list?.page ?? 1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [rowState, setRowState] = useState<Record<string, { loading?: boolean, error?: string }>>({})
  const [needLogin, setNeedLogin] = useState(false)
  const autoLoaded = useRef(memory.list !== null)

  useEffect(() => { memory.filters = filters }, [filters])

  const check = useCallback(async () => {
    setStatus({ kind: 'checking' })
    try {
      const s = await fetchStatus()
      if (!s) { setStatus({ kind: 'web' }); onAvailability?.(false); return }
      setStatus({ kind: 'ok', status: s })
      setNeedLogin(!s.loggedIn && !s.expired)
      onAvailability?.(s.installed)
      setFilters(f => (f.env ? f : { ...f, env: s.env ?? 'production' }))
    } catch (err) {
      setStatus({ kind: 'error', message: err instanceof Error ? err.message : 'Không kiểm tra được Webadmin CLI.' })
      onAvailability?.(false)
    }
  }, [onAvailability])

  useEffect(() => { void check() }, [check])

  const load = useCallback(async (f: Filters, pageNo: number) => {
    if (!f.env) return
    const { from, to } = rangeOf(f, today)
    if (!(to > from)) { setError('Ngày kết thúc phải từ ngày bắt đầu trở đi.'); return }
    setBusy(true)
    setError('')
    try {
      const result = await fetchFeedback({ env: f.env, from, to, page: pageNo, limit: PAGE_SIZE, appId: f.appId, source: f.source, search: f.search })
      setList(result); setListEnv(result.env); setPage(result.page || pageNo)
      memory.list = result; memory.listEnv = result.env
      setNeedLogin(false)
    } catch (err) {
      if (err instanceof WebadminError && err.code === 'not_logged_in') setNeedLogin(true)
      if (err instanceof WebadminError && err.code === 'cli_missing') void check()
      setError(err instanceof Error ? err.message : 'Không lấy được feedback.')
    } finally {
      setBusy(false)
    }
  }, [today, check])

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
      await loadText(res.text, res.fileName, `Webadmin · ${ENV_LABEL[res.env]} · #${autoId}`)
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
  if (status.kind === 'web') return <StateCard tone="muted" title="Đang mở bản web" onUseFile={onUseFile}>
    <p>Lấy từ Webadmin chỉ chạy khi bạn mở App Hub trên máy mình (<code>yarn dev</code>), vì lệnh <code>webadmin</code> dùng phiên đăng nhập SSO của riêng bạn. Trên bản web, hãy nạp file log.</p>
  </StateCard>
  if (status.kind === 'error') return <StateCard tone="warning" title="Không kiểm tra được Webadmin CLI" onRetry={check} onUseFile={onUseFile}><p>{status.message}</p></StateCard>
  if (!status.status.installed) return <StateCard tone="warning" title="Chưa cài Webadmin CLI" onRetry={check} onUseFile={onUseFile}>
    <p>Cài một lần trên máy bạn, chạy <code>webadmin login</code>, rồi bấm Kiểm tra lại.</p>
    <pre className="wa-cmd">npm i -g @momo-platform/webadmin-cli</pre>
    <p><a href="https://adminapp.momocdn.net/cli" target="_blank" rel="noreferrer">Hướng dẫn cài (trang Webadmin CLI)</a></p>
  </StateCard>

  const s = status.status
  const env = filters.env ?? 'production'
  const totalPages = list ? Math.max(1, Math.ceil(list.total / PAGE_SIZE)) : 1

  return (
    <div className="fl-stack">
      <section className="panel wa-bar" aria-label="Trạng thái Webadmin CLI">
        <span className={`wa-dot ${needLogin ? 'is-warn' : 'is-ok'}`} aria-hidden="true" />
        <strong>{needLogin ? 'Chưa đăng nhập Webadmin' : 'Đã kết nối Webadmin CLI'}</strong>
        {s.user && <span>Tài khoản <strong>{s.user}</strong></span>}
        <span className="fl-muted">Gọi qua lệnh <code>webadmin</code> trên máy bạn, bằng quyền của chính bạn</span>
        <button type="button" className="btn btn-outline btn-sm wa-bar-end" onClick={check}>Kiểm tra lại</button>
      </section>

      {needLogin && (
        <div className="notice notice-warning wa-login" role="alert">
          <p><strong>Cần đăng nhập.</strong> Chạy lệnh dưới trong terminal; trình duyệt sẽ mở trang SSO MoMo. Xong thì bấm Kiểm tra lại.</p>
          <pre className="wa-cmd">webadmin login</pre>
        </div>
      )}

      <form className="panel wa-filters" onSubmit={submit} aria-label="Bộ lọc feedback">
        <div className="wa-field">
          <label htmlFor="wa-env">Môi trường</label>
          <select id="wa-env" value={env} onChange={e => setFilters(f => ({ ...f, env: e.target.value as WebadminEnv }))}>
            {ENVS.map(v => <option key={v} value={v}>{ENV_LABEL[v]}</option>)}
          </select>
        </div>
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
        <div className="wa-field">
          <label htmlFor="wa-app">Mini app (appId)</label>
          <input id="wa-app" type="text" value={filters.appId} placeholder="vd: vn.momo.paylaterverse" spellCheck={false} onChange={e => setFilters(f => ({ ...f, appId: e.target.value }))} />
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
        <p className="fl-muted wa-hint">Đổi môi trường ở đây cũng đổi cho lệnh <code>webadmin</code> trong terminal của bạn. Theo tài liệu CLI, Staging và Production đọc chung kho feedback; UAT là kho riêng.</p>
      </form>

      {error && <p className="notice notice-danger" role="alert">{error}</p>}

      {list && (
        <section className="panel wa-list" aria-labelledby="wa-list-h">
          <div className="wa-list-head">
            <h2 id="wa-list-h" className="fl-h2">{list.total.toLocaleString('vi-VN')} feedback {rangeLabel(filters)}{listEnv ? ` · ${ENV_LABEL[listEnv]}` : ''}</h2>
            <span className="fl-muted">Bấm Mở log để phân tích ở Tổng quan / Xem log / Cornerstone như khi nạp file.</span>
          </div>
          {list.rows.length === 0 ? <p className="fl-empty">Không có feedback nào khớp bộ lọc.</p> : (
            <div className="wa-table-wrap">
              <table className="wa-table">
                <thead>
                  <tr>
                    <th scope="col" style={{ width: '9%' }}>autoId</th>
                    <th scope="col" style={{ width: '8%' }}>Giờ</th>
                    <th scope="col" style={{ width: '20%' }}>Mini app · feature</th>
                    <th scope="col" style={{ width: '37%' }}>Người dùng viết</th>
                    <th scope="col" style={{ width: '11%' }}>Thiết bị · App</th>
                    <th scope="col" style={{ width: '15%' }}>Log</th>
                  </tr>
                </thead>
                <tbody>
                  {list.rows.map(r => {
                    const st = rowState[r.autoId] ?? {}
                    return (
                      <tr key={r.autoId}>
                        <td><code>{r.autoId}</code></td>
                        <td className="wa-num">{vnClock(r.time, today)}</td>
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

function StateCard({ tone, title, children, onRetry, onUseFile }: { tone: 'warning' | 'muted', title: string, children: ReactNode, onRetry?: () => void, onUseFile: () => void }) {
  return (
    <section className="panel wa-state" aria-label={title}>
      <h2 className="wa-state-title"><span className={`wa-dot ${tone === 'warning' ? 'is-warn' : 'is-muted'}`} aria-hidden="true" />{title}</h2>
      {children}
      <div className="wa-state-actions">
        {onRetry && <button type="button" className="btn btn-outline" onClick={onRetry}>Kiểm tra lại</button>}
        <button type="button" className="btn btn-outline" onClick={onUseFile}>Chuyển sang Nạp file log</button>
      </div>
    </section>
  )
}
