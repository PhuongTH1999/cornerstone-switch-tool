import { useEffect, useState } from 'react'
import { CNS_PROXY_PATH } from '../../lib/devtools/cnsProxy'
import { maskText } from '../../lib/devtools/inspector'
import { buildRequest, classifyProxyResponse, clearSavedFields, emptyLayoutHint, emptyLiveForm, parseCurl, pickPersistable, preCallWarning, restoreForm } from '../../lib/devtools/liveRequest'
import type { LiveForm } from '../../lib/devtools/liveRequest'

const STORAGE_KEY = 'cornerstone-devtools-live-request'
const CALL_TIMEOUT_MS = 15_000

interface Props {
  /** Response (đã che dữ liệu nhạy cảm) để đưa vào editor, kèm ref_id đã dùng */
  onResponse: (text: string, refId: string, meta: { env: LiveForm['env']; appVersion: string }) => void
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
  const field = (key: 'userID' | 'agent_id' | 'ref_id' | 'service_id' | 'app_code' | 'app_version' | 'lang' | 'skipFirstLoadTypes', label: string, hint?: string, placeholder?: string) => (
    <label className="dev-field">
      <span>{label}</span>
      <input value={form[key]} onChange={e => set(key, e.target.value)} spellCheck={false} autoComplete="off" placeholder={placeholder} />
      {hint && <small>{hint}</small>}
    </label>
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
        onResponse(masked ? masked.text : JSON.stringify(outcomeOf.json, null, 2), form.ref_id.trim(), { env: form.env, appVersion: form.app_version.trim() })
        setOutcome({ status: response.status, ms, hint: emptyLayoutHint(built.body, outcomeOf.json) ?? undefined, note: masked ? `Đã che ${masked.paths.length} giá trị nhạy cảm trong response.` : undefined })
      } else {
        setOutcome({ status: response.status, ms, error: outcomeOf.message })
      }
    } catch (err) {
      const aborted = (err as Error).name === 'AbortError'
      setOutcome({ ms: Math.round(performance.now() - started), error: aborted ? `Quá ${CALL_TIMEOUT_MS / 1000} giây không có phản hồi.` : 'Không gọi được /cns-layout (server dev/Vercel có chạy không?).' })
    } finally {
      clearTimeout(timer)
      setBusy(false)
    }
  }

  return (
    <details className="dev-live" open>
      <summary>Gọi API layout (staging / dev)</summary>
      <p className="dev-muted">
        Gọi qua proxy của tool (<code>{CNS_PROXY_PATH}</code>); production bị chặn. Form nhớ mọi trường trong trình duyệt này, trừ <code>ref_id</code> và <code>service_id</code>.
      </p>

      <label className="dev-field">
        <span>Dán curl</span>
        <textarea value={curl} onChange={e => setCurl(e.target.value)} rows={3} spellCheck={false} autoComplete="off" placeholder="curl 'https://m.mservice.io/...' -H 'env: staging' --data-raw '{...}'" />
      </label>
      <div className="dev-actions">
        <button className="dev-btn" onClick={applyCurl} disabled={curl.trim() === ''}>Điền form từ curl</button>
      </div>
      {curlWarnings.map((w, i) => <p key={i} className="dev-warning warn">{w}</p>)}

      <div className="dev-grid">
        <label className="dev-field">
          <span>env</span>
          <select value={form.env} onChange={e => set('env', e.target.value as LiveForm['env'])}><option value="staging">staging</option><option value="dev">dev</option></select>
        </label>
        {field('ref_id', 'ref_id *')}
        {field('service_id', 'service_id', 'Luôn được gửi; để trống thì gửi chuỗi rỗng.', 'để trống = ""')}
        {field('app_version', 'app_version *', 'Số nguyên, ví dụ 50401')}
        {field('app_code', 'app_code', 'Ví dụ 5.4.1')}
        <label className="dev-field">
          <span>device_os</span>
          <select value={form.device_os} onChange={e => set('device_os', e.target.value as LiveForm['device_os'])}><option value="ANDROID">ANDROID</option><option value="IOS">IOS</option></select>
        </label>
        <label className="dev-field">
          <span>devicePerformance</span>
          <select value={form.devicePerformance} onChange={e => set('devicePerformance', e.target.value as LiveForm['devicePerformance'])}><option value="high-end">high-end</option><option value="low-end">low-end</option></select>
        </label>
        {field('lang', 'lang')}
        {field('skipFirstLoadTypes', 'skipFirstLoadTypes', 'Phân tách bằng dấu phẩy, ví dụ popup')}
        {field('userID', 'userID')}
        {field('agent_id', 'agent_id')}
        <label className="dev-field">
          <span>session</span>
          <input type="password" name="cns-live-session" value={form.session} onChange={e => set('session', e.target.value)} autoComplete="off" spellCheck={false} />
          <small>Session được lưu trong trình duyệt này (localStorage) để tiện test; chỉ dùng session staging/dev, bấm Xoá khi dùng máy chung.</small>
        </label>
      </div>

      <div className="dev-actions">
        <button className="dev-btn active" onClick={call} disabled={busy}>{busy ? 'Đang gọi...' : 'Gọi API'}</button>
        <button className="dev-btn" onClick={() => { setForm(emptyLiveForm()); setOutcome(null); setCurlWarnings([]) }}>Đặt lại</button>
        <button className="dev-btn" onClick={clearSaved}>Xoá dữ liệu đã lưu</button>
      </div>

      {preCallWarning(form) && <p className="dev-warning warn">{preCallWarning(form)}</p>}

      {outcome && (
        <p className={`dev-warning ${outcome.error ? 'error' : 'info'}`}>
          {outcome.status !== undefined && <>HTTP <b>{outcome.status}</b> · </>}
          {outcome.ms !== undefined && <>{outcome.ms} ms · </>}
          {outcome.error ?? 'OK, response đã vào editor và được phân tích.'} {outcome.note}
        </p>
      )}
      {outcome?.hint && <p className="dev-warning warn">{outcome.hint}</p>}
    </details>
  )
}
