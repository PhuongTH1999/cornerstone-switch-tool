import { useEffect, useState } from 'react'
import { CNS_PROXY_PATH } from '../../lib/devtools/cnsProxy'
import { maskText } from '../../lib/devtools/inspector'
import { buildRequest, classifyProxyResponse, clearSavedFields, emptyLayoutHint, emptyLiveForm, parseCurl, pickPersistable, preCallWarning, restoreForm } from '../../lib/devtools/liveRequest'
import type { LiveForm } from '../../lib/devtools/liveRequest'

const STORAGE_KEY = 'cornerstone-devtools-live-request'
const CALL_TIMEOUT_MS = 15_000

interface Props {
  /** Response (đã che dữ liệu nhạy cảm) để đưa vào editor, kèm ref_id đã dùng */
  onResponse: (text: string, refId: string, meta: { env: LiveForm['env']; appVersion: string; deviceOs: LiveForm['device_os'] }) => void
}

interface Outcome {
  /** Gợi ý khi response thành công nhưng lazy_loads rỗng */
  hint?: string
  status?: number
  ms?: number
  error?: string
  note?: string
}

function loadForm(): LiveForm {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return restoreForm(raw ? JSON.parse(raw) : null)
  } catch {
    return emptyLiveForm()
  }
}

export default function LiveRequest({ onResponse }: Props) {
  const [form, setForm] = useState<LiveForm>(loadForm)
  const [curl, setCurl] = useState('')
  const [curlWarnings, setCurlWarnings] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)

  // Nhớ tài khoản test (kể cả session) để khỏi gõ lại; ref_id và service_id không được nhớ (xem PERSISTED_KEYS).
  // Giá trị lưu ở đây vẫn bị che trong editor, Inspector và snapshot.
  useEffect(() => {
    try {
      const saved = JSON.stringify(pickPersistable(form))
      // Form về mặc định (sau khi xoá): bỏ hẳn entry thay vì ghi một bản rỗng
      if (saved === JSON.stringify(pickPersistable(emptyLiveForm()))) localStorage.removeItem(STORAGE_KEY)
      else localStorage.setItem(STORAGE_KEY, saved)
    } catch { /* storage bị chặn: không nhớ */ }
  }, [form])

  const set = <K extends keyof LiveForm>(key: K, value: LiveForm[K]) => setForm(prev => ({ ...prev, [key]: value }))
  const field = (key: 'userID' | 'agent_id' | 'ref_id' | 'service_id' | 'app_code' | 'app_version' | 'lang' | 'skipFirstLoadTypes', label: string, opts: { required?: boolean; hint?: string; placeholder?: string } = {}) => (
    <label className="dev-field">
      <span className="dev-label">{label}{opts.required && <span className="dev-required" aria-hidden="true">*</span>}</span>
      <input value={form[key]} onChange={e => set(key, e.target.value)} spellCheck={false} autoComplete="off" placeholder={opts.placeholder} required={opts.required} />
      {opts.hint && <span className="dev-hint">{opts.hint}</span>}
    </label>
  )
  const segment = <K extends 'env' | 'device_os'>(key: K, label: string, options: [LiveForm[K], string][]) => (
    <div className="dev-field">
      <span className="dev-label" id={`live-${key}`}>{label}</span>
      <div className="segmented" role="group" aria-labelledby={`live-${key}`}>
        {options.map(([value, text]) => (
          <button key={value} type="button" aria-pressed={form[key] === value} onClick={() => set(key, value)}>{text}</button>
        ))}
      </div>
    </div>
  )

  const clearSaved = () => {
    try { localStorage.removeItem(STORAGE_KEY) } catch { /* storage bị chặn: không có gì để xoá */ }
    // Không ghi lại ngay: effect lưu lại các giá trị mặc định (rỗng) sau khi form được đặt lại
    setForm(prev => clearSavedFields(prev))
    setOutcome(null)
    setCurlWarnings([])
  }

  const applyCurl = () => {
    const parsed = parseCurl(curl)
    setForm(prev => ({ ...prev, ...parsed.form }))
    setCurlWarnings(parsed.warnings)
    // Xóa curl khỏi bộ nhớ trang ngay sau khi đọc: nó chứa session
    setCurl('')
  }

  const call = async () => {
    const built = buildRequest(form)
    if (built.errors.length) { setOutcome({ error: built.errors.join(' ') }); return }
    setBusy(true)
    setOutcome(null)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS)
    const started = performance.now()
    try {
      const response = await fetch(CNS_PROXY_PATH, { method: 'POST', headers: built.headers, body: built.body, signal: controller.signal })
      const ms = Math.round(performance.now() - started)
      const text = await response.text()
      const outcomeOf = classifyProxyResponse(response.status, text)
      if (outcomeOf.kind === 'ok') {
        const masked = maskText(text)
        onResponse(masked ? masked.text : JSON.stringify(outcomeOf.json, null, 2), form.ref_id.trim(), { env: form.env, appVersion: form.app_version.trim(), deviceOs: form.device_os })
        setOutcome({ status: response.status, ms, hint: emptyLayoutHint(built.body, outcomeOf.json) ?? undefined, note: masked ? `Đã che ${masked.paths.length} giá trị nhạy cảm.` : undefined })
      } else {
        setOutcome({ status: response.status, ms, error: outcomeOf.message })
      }
    } catch (err) {
      const aborted = (err as Error).name === 'AbortError'
      setOutcome({ ms: Math.round(performance.now() - started), error: aborted ? `Quá ${CALL_TIMEOUT_MS / 1000} giây không có phản hồi.` : 'Không gọi được /cns-layout. Server dev hoặc Vercel có đang chạy không?' })
    } finally {
      clearTimeout(timer)
      setBusy(false)
    }
  }

  const warning = preCallWarning(form)

  return (
    <div className="dev-live">
      <details className="dev-inline-disclosure top">
        <summary>Điền nhanh từ lệnh curl</summary>
        <div className="dev-inline-body">
          <label className="dev-field">
            <span className="dev-label">Dán curl</span>
            <textarea value={curl} onChange={e => setCurl(e.target.value)} rows={3} spellCheck={false} autoComplete="off" placeholder="curl 'https://m.mservice.io/...' -H 'env: staging' --data-raw '{...}'" />
            <span className="dev-hint">Tool đọc các trường rồi xoá curl khỏi ô này ngay, vì curl có chứa session.</span>
          </label>
          <div className="dev-form-actions">
            <button type="button" className="btn btn-outline btn-sm" onClick={applyCurl} disabled={curl.trim() === ''}>Điền form</button>
          </div>
          {curlWarnings.map((w, i) => <p key={i} className="dev-msg warn">{w}</p>)}
        </div>
      </details>

      <div className="dev-segment-row">
        {segment('env', 'Môi trường', [['staging', 'Staging'], ['dev', 'Dev']])}
        {segment('device_os', 'Hệ điều hành', [['ANDROID', 'Android'], ['IOS', 'iOS']])}
      </div>

      <div className="dev-grid">
        {field('ref_id', 'ref_id', { required: true, placeholder: 'AllServiceScreen' })}
        {field('app_version', 'app_version', { required: true, hint: 'Build number, ví dụ 50401', placeholder: '50401' })}
        {field('app_code', 'app_code', { hint: 'Version app, ví dụ 5.4.1' })}
        {field('service_id', 'service_id', { hint: 'Để trống thì gửi chuỗi rỗng.' })}
      </div>

      <fieldset className="dev-fieldset">
        <legend>Tài khoản test</legend>
        <span className="dev-hint">Lưu trên trình duyệt này để khỏi nhập lại. Chỉ dùng tài khoản staging hoặc dev.</span>
        <div className="dev-grid">
          {field('userID', 'userID')}
          {field('agent_id', 'agent_id', { hint: 'Thiếu thì API trả lazy_loads rỗng.' })}
          <label className="dev-field span-2">
            <span className="dev-label">session</span>
            <input type="password" name="cns-live-session" value={form.session} onChange={e => set('session', e.target.value)} autoComplete="off" spellCheck={false} />
          </label>
        </div>
      </fieldset>

      <details className="dev-inline-disclosure">
        <summary>Tuỳ chọn khác</summary>
        <div className="dev-inline-body dev-grid">
          <label className="dev-field">
            <span className="dev-label">devicePerformance</span>
            <select value={form.devicePerformance} onChange={e => set('devicePerformance', e.target.value as LiveForm['devicePerformance'])}><option value="high-end">high-end</option><option value="low-end">low-end</option></select>
          </label>
          {field('lang', 'lang')}
          {field('skipFirstLoadTypes', 'skipFirstLoadTypes', { hint: 'Phân tách bằng dấu phẩy, ví dụ popup' })}
        </div>
      </details>

      {warning && <p className="dev-msg warn">{warning}</p>}

      <div className="dev-form-actions">
        <button type="button" className="btn btn-primary" onClick={call} disabled={busy}>{busy ? 'Đang gọi…' : 'Gọi API'}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setForm(emptyLiveForm()); setOutcome(null); setCurlWarnings([]) }}>Đặt lại form</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={clearSaved}>Quên tài khoản đã lưu</button>
        <span className="dev-hint">Qua proxy <code>{CNS_PROXY_PATH}</code>. Production bị chặn.</span>
      </div>

      {outcome && (
        <div className="dev-status" role="status">
          {outcome.status !== undefined && <span className={`tag ${outcome.error ? 'tag-danger' : 'tag-success'}`}>HTTP {outcome.status}</span>}
          {outcome.ms !== undefined && <span className="dev-hint">{outcome.ms} ms</span>}
          <span>{outcome.error ?? 'Đã nhận response. Kết quả ở bên phải.'} {outcome.note}</span>
        </div>
      )}
      {outcome?.hint && <p className="dev-msg warn">{outcome.hint}</p>}
    </div>
  )
}
