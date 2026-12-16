import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { BackToModule, CommandBlock, CopyButton, ErrorNotice, StatusTag } from '../../components/automation/parts'
import { useAuth } from '../../context/AuthContext'
import { CLI_REPOS, envCommand, runCommand, uploadCommand, type CliRepo } from '../../lib/automation/cli'
import { PLAT_LABEL, personText, pkgLabel, runTitle, timeText } from '../../lib/automation/format'
import { MAX_IMPORT_BYTES, TOO_LARGE, readPerfFile, type PerfFile } from '../../lib/automation/perfFile'
import { automationApi, automationBase, type ApiToken, type CreatedToken, type RunSummary } from '../../lib/automationApi'
import '../../styles/metrics.scss'
import '../../styles/automation.scss'

const POLL_MS = 10_000
const QUIET_POLL_MS = 30_000
const QUIET_AFTER_MS = 120_000
const MAX_ACTIVE_TOKENS = 5

export default function UploadPage() {
  const canEdit = useAuth().can('automation', 'edit')
  const [refresh, setRefresh] = useState(0)
  return (
    <main className="page au-page metrics">
      <BackToModule />
      <header>
        <h1 className="page-title">Gửi kết quả</h1>
        <p className="page-lead">Thả file momo-perf đã ghi vào đây, hoặc để lệnh momo-perf tự gửi sau mỗi vòng chạy.</p>
      </header>
      {!canEdit && <p className="notice">Bạn chỉ có quyền xem. Cần quyền Chỉnh sửa ở mảng Automation để gửi kết quả và tạo token.</p>}
      <div className="au-columns">
        {canEdit && <FileUpload onSent={() => setRefresh(n => n + 1)} />}
        <RecentRuns refresh={refresh} />
      </div>
      {canEdit && <div className="au-columns"><Tokens /><CliGuide /></div>}
      <WhatIsSent />
    </main>
  )
}

function FileUpload({ onSent }: { onSent: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [file, setFile] = useState<{ name: string, data: PerfFile } | null>(null)
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sentId, setSentId] = useState('')

  const open = async (next: File | undefined) => {
    if (!next || busy) return
    setError(''); setSentId(''); setFile(null)
    if (next.size > MAX_IMPORT_BYTES) { setError(TOO_LARGE); return }
    try { setFile({ name: next.name, data: readPerfFile(await next.text()) }) } catch (e) { setError((e as Error).message) }
  }
  const drop = (event: DragEvent) => { event.preventDefault(); setOver(false); void open(event.dataTransfer.files[0]) }
  const send = async () => {
    if (!file) return
    setBusy(true); setError('')
    try {
      const { id } = await automationApi.importRun(file.data.jsonl, { ...file.data.meta, ...(label.trim() ? { label: label.trim() } : {}) })
      setSentId(id); setFile(null); setLabel(''); onSent()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <section aria-label="Gửi file" className="au-stack">
      <input ref={input} type="file" accept=".jsonl" hidden onChange={event => { void open(event.target.files?.[0]); event.target.value = '' }} />
      <div className={`metrics-drop${over ? ' is-dragging' : ''}`} onDragOver={event => { event.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={drop}>
        {file ? <>
          <p className="metrics-drop-title">{file.name}</p>
          <p className="metrics-drop-sub">
            {[file.data.pkgs.map(pkgLabel).join(', '), file.data.meta.device?.model, file.data.meta.plat && PLAT_LABEL[file.data.meta.plat],
              `${file.data.events.toLocaleString('vi-VN')} sự kiện`, file.data.iterations > 0 && `${file.data.iterationsOk}/${file.data.iterations} vòng đạt`].filter(Boolean).join(' · ')}
            {file.data.skipped > 0 && `. Bỏ qua ${file.data.skipped} dòng không phải sự kiện benchmark hoặc quá dài.`}
          </p>
          <label className="au-label">Nhãn (không bắt buộc)<input value={label} maxLength={120} onChange={event => setLabel(event.target.value)} placeholder="Ví dụ: UAT build 5.12" disabled={busy} /></label>
          <div className="au-actions">
            <button type="button" className="btn btn-primary" onClick={() => void send()} disabled={busy}>{busy ? 'Đang gửi…' : 'Gửi lên App Hub'}</button>
            <button type="button" className="btn btn-ghost" onClick={() => setFile(null)} disabled={busy}>Bỏ file này</button>
          </div>
        </> : <>
          <p className="metrics-drop-title">Thả file .jsonl vào đây</p>
          <p className="metrics-drop-sub">File do momo-perf record hoặc momo-perf run ghi ra, tối đa khoảng 4 MB. Bạn xem lại nội dung trước khi gửi.</p>
          <button type="button" className="btn btn-primary" onClick={() => input.current?.click()}>Chọn file</button>
        </>}
      </div>
      {error && <ErrorNotice message={error} />}
      {sentId && <p className="notice notice-success" role="status">Đã gửi. <Link to={`/automation/runs/${encodeURIComponent(sentId)}`}>Xem kết quả</Link></p>}
    </section>
  )
}

/** Latest runs while the page is open: every 10 s, every 30 s after two quiet minutes, never while the tab is hidden. */
function RecentRuns({ refresh }: { refresh: number }) {
  const [runs, setRuns] = useState<RunSummary[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let cancelled = false
    let timer: number | undefined
    let seen = ''
    let changedAt = Date.now()
    const tick = async () => {
      if (!document.hidden) {
        try {
          const next = (await automationApi.runs({ limit: 5 })).runs
          if (cancelled) return
          const key = next.map(run => `${run.id}:${run.status}:${run.iterTotal}`).join()
          if (key !== seen) { seen = key; changedAt = Date.now() }
          setRuns(next); setError('')
        } catch (e) {
          if (cancelled) return
          setError((e as Error).message)
        }
      }
      timer = window.setTimeout(tick, Date.now() - changedAt > QUIET_AFTER_MS ? QUIET_POLL_MS : POLL_MS)
    }
    void tick()
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [refresh])

  return (
    <section className="metrics-card" aria-labelledby="au-recent">
      <div className="metrics-card-head"><div><h2 id="au-recent">Kết quả vừa nhận</h2><p className="metrics-meta">Tự cập nhật khi trang đang mở.</p></div><Link to="/automation/runs">Xem tất cả</Link></div>
      {error && <p className="au-muted" role="status">{error} Trang sẽ tự thử lại.</p>}
      {runs === null ? !error && <p className="au-muted" role="status">Đang tải…</p>
        : runs.length === 0 ? <p className="au-muted">Chưa nhận kết quả nào.</p>
          : <ul className="au-recent">
            {runs.map(run => (
              <li key={run.id}>
                <Link to={`/automation/runs/${encodeURIComponent(run.id)}`}>{runTitle(run)}</Link>
                <StatusTag status={run.status} />
                <span className="metrics-muted">{[run.pkgs.map(pkgLabel).join(', '), run.iterTotal > 0 && `${run.iterOk}/${run.iterTotal} vòng đạt`, personText(run), timeText(run.createdAt)].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>}
    </section>
  )
}

function Tokens() {
  const [tokens, setTokens] = useState<ApiToken[] | null>(null)
  const [name, setName] = useState('')
  // The full token lives only here, and is gone once the page closes
  const [created, setCreated] = useState<CreatedToken | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try { setTokens(await automationApi.tokens()); setError('') } catch (e) { setError((e as Error).message) }
  }, [])
  useEffect(() => { void load() }, [load])

  const active = (tokens ?? []).filter(token => !token.revoked_at && !(token.expires_at && Date.parse(token.expires_at) <= Date.now()))
  const full = active.length >= MAX_ACTIVE_TOKENS

  const create = async (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return
    setBusy(true); setError('')
    try { setCreated(await automationApi.createToken(name.trim())); setName(''); await load() }
    catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const revoke = async (token: ApiToken) => {
    if (!window.confirm(`Thu hồi token "${token.name}" (mp_…${token.last4})? Máy đang dùng token này sẽ không gửi được nữa.`)) return
    setBusy(true); setError('')
    try { await automationApi.revokeToken(token.id); if (created?.id === token.id) setCreated(null); await load() }
    catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <section className="metrics-card" aria-labelledby="au-tokens">
      <div className="metrics-card-head"><div><h2 id="au-tokens">Token của bạn</h2><p className="metrics-meta">Token là chìa khóa để lệnh momo-perf gửi kết quả dưới tên bạn. Hết hạn sau 90 ngày, tối đa {MAX_ACTIVE_TOKENS} token cùng lúc.</p></div></div>
      {error && <ErrorNotice message={error} onRetry={() => void load()} />}
      {created && (
        <div className="notice au-token" role="status">
          <p><strong>Copy token ngay.</strong> App Hub chỉ hiện token đầy đủ một lần này.</p>
          <div className="au-token-value"><code>{created.token}</code><CopyButton value={created.token} label="Copy token" primary /><button type="button" className="btn btn-ghost btn-sm" onClick={() => setCreated(null)}>Đã lưu, ẩn đi</button></div>
        </div>
      )}
      <form className="au-token-form" onSubmit={event => void create(event)}>
        <label>Tên token<input value={name} maxLength={60} onChange={event => setName(event.target.value)} placeholder="Ví dụ: MacBook của tôi" disabled={busy || full} /></label>
        <button type="submit" className="btn btn-primary" disabled={busy || full || !name.trim()}>Tạo token</button>
      </form>
      {full && <p className="au-muted">Bạn đã có đủ {MAX_ACTIVE_TOKENS} token. Thu hồi một token để tạo mới.</p>}
      {active.length > 0 && (
        <ul className="au-recent">
          {active.map(token => (
            <li key={token.id}>
              <strong>{token.name}</strong><code>mp_…{token.last4}</code>
              <span className="metrics-muted">{token.last_used_at ? `Dùng lần cuối ${timeText(token.last_used_at)}` : 'Chưa dùng'}{token.expires_at && ` · hết hạn ${timeText(token.expires_at)}`}</span>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => void revoke(token)} disabled={busy}>Thu hồi</button>
            </li>
          ))}
        </ul>
      )}
      {tokens !== null && active.length === 0 && <p className="au-muted">Bạn chưa có token nào còn dùng được.</p>}
    </section>
  )
}

function CliGuide() {
  return (
    <section className="metrics-card" aria-labelledby="au-cli">
      <div className="metrics-card-head"><div><h2 id="au-cli">Gửi bằng lệnh momo-perf</h2><p className="metrics-meta">Chạy từ thư mục nào cũng được. Chưa cài momo-perf hoặc chưa nối điện thoại? <Link to="/automation/guide">Xem hướng dẫn</Link></p></div></div>
      <div className="au-stack">
        <CommandBlock title="1. Đặt token và địa chỉ App Hub (thay <token> bằng token của bạn)" command={envCommand(automationBase())} />
        <CommandBlock title="2. Chạy và gửi luôn (thay <serial> bằng mã máy, xem bằng momo-perf devices)" command={runCommand()} />
        <CommandBlock title="Hoặc gửi một file đã ghi xong" command={uploadCommand()} />
        <RepoCommands />
      </div>
    </section>
  )
}

function RepoCommands() {
  const [repo, setRepo] = useState<CliRepo>('momo-app')
  return (
    <details className="au-dev">
      <summary>Dành cho dev có repo</summary>
      <div className="au-stack">
        <p className="au-muted">Dùng momo-perf nằm trong repo, không cần cài riêng. Đặt token như bước 1, rồi chạy ở thư mục gốc của repo bạn chọn.</p>
        <div className="segmented" role="group" aria-label="Chạy lệnh từ repo nào">
          {(Object.keys(CLI_REPOS) as CliRepo[]).map(name => <button key={name} type="button" aria-pressed={repo === name} onClick={() => setRepo(name)}>{name}</button>)}
        </div>
        <CommandBlock title="Chạy và gửi luôn" command={runCommand(repo)} />
        <CommandBlock title="Gửi một file đã ghi xong" command={uploadCommand(repo)} />
      </div>
    </details>
  )
}

function WhatIsSent() {
  return (
    <section className="metrics-card au-sent" aria-label="Dữ liệu được gửi">
      <div><h2>Có gửi</h2><ul><li>Thời gian của từng marker và loại block</li><li>Kết quả từng vòng chạy và câu báo lỗi</li><li>Máy: mã máy, tên máy, hệ điều hành</li><li>Phiên bản app, case đã chạy và nhãn bạn đặt</li></ul></div>
      <div><h2>Không gửi</h2><ul><li>Ảnh chụp màn hình</li><li>Nội dung giao diện (UI dump)</li><li>Log của thiết bị</li></ul></div>
    </section>
  )
}
