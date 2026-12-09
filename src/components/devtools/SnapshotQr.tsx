import { useState } from 'react'
import API_BASE_URL from '../../config/api'
import { DEFAULT_MINI_APP_URL } from '../../lib/miniAppUrl'
import { SNAPSHOT_ENVS, SNAPSHOT_PATH, buildSnapshotBody, networkFailureMessage, parseCreatedText, snapshotLink } from '../../lib/devtools/snapshot'
import type { CreatedSnapshot, SnapshotMeta } from '../../lib/devtools/snapshot'
import type { InspectPlatform } from '../../lib/devtools/inspector'

const URL_KEY = 'cornerstone-devtools-preview-url'

interface Props {
  text: string
  refId: string
  blockId: string
  platform: InspectPlatform
  env: SnapshotMeta['env']
  appVersion: string
  onMetaChange: (change: { env?: SnapshotMeta['env']; appVersion?: string }) => void
}

function loadUrl(): string {
  try { return localStorage.getItem(URL_KEY) || DEFAULT_MINI_APP_URL } catch { return DEFAULT_MINI_APP_URL }
}

const formatTime = (value: string) => new Date(value).toLocaleString('vi-VN')

export default function SnapshotQr({ text, refId, blockId, platform, env, appVersion, onMetaChange }: Props) {
  const [baseUrl, setBaseUrl] = useState(loadUrl)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [result, setResult] = useState<{ created: CreatedSnapshot; link: string; qr: string; masked: number } | null>(null)

  const changeUrl = (value: string) => {
    setBaseUrl(value)
    try { localStorage.setItem(URL_KEY, value) } catch { /* không nhớ được: không sao */ }
  }

  const create = async () => {
    setError('')
    setResult(null)
    const built = buildSnapshotBody(text, { refId, blockId, platform, env, appVersion })
    if (!built.ok) { setError(built.error); return }
    setBusy(true)
    try {
      const response = await fetch(`${API_BASE_URL.replace(/\/+$/, '')}${SNAPSHOT_PATH}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: built.body,
      })
      const created = parseCreatedText(response.status, await response.text())
      const link = snapshotLink(baseUrl, created.id)
      const { default: QRCode } = await import('qrcode')
      const qr = await QRCode.toDataURL(link, { width: 320, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#111827', light: '#FFFFFF' } })
      setResult({ created, link, qr, masked: built.masked.length })
    } catch (err) {
      setError(err instanceof TypeError ? networkFailureMessage() : err instanceof Error ? err.message : 'Không tạo được snapshot.')
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result.link)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { /* clipboard bị chặn: chọn và copy tay */ }
  }

  return (
    <details className="dev-step dev-disclosure">
      <summary>
        <span>
          <span className="dev-disclosure-title">Xem trên điện thoại <span className="tag tag-warning">Thử nghiệm</span></span>
          <span className="dev-disclosure-sub">Tạo mã QR cho layout đang kiểm tra</span>
        </span>
      </summary>
      <div className="dev-disclosure-body">
        <p className="dev-msg warn">Màn hình preview trên mini app chưa làm xong, nên quét QR hiện <b>chưa xem được</b> layout. Xem trang Docs → Preview layout trên mini app.</p>
        <p className="dev-muted">
          Layout được gửi lên server và lưu 24 giờ (đã che session, userID, agent_id, số điện thoại). QR chỉ chứa <code>snapshotId</code>, không chứa layout hay dữ liệu người dùng.
        </p>
        <div className="dev-segment-row">
          <div className="dev-field">
            <span className="dev-label" id="snap-env">Môi trường</span>
            <div className="segmented" role="group" aria-labelledby="snap-env">
              {SNAPSHOT_ENVS.map(v => <button key={v} type="button" aria-pressed={env === v} onClick={() => onMetaChange({ env: v })}>{v}</button>)}
            </div>
          </div>
        </div>
        <div className="dev-grid">
          <label className="dev-field">
            <span className="dev-label">appVersion</span>
            <input value={appVersion} onChange={e => onMetaChange({ appVersion: e.target.value })} spellCheck={false} autoComplete="off" />
          </label>
          <label className="dev-field span-2">
            <span className="dev-label">Link mini app preview</span>
            <input value={baseUrl} onChange={e => changeUrl(e.target.value)} spellCheck={false} />
            <span className="dev-hint">Tạm dùng link mini app SDUI. Thay bằng link thật khi team miniapp làm xong. Dùng <code>{'{snapshotId}'}</code> nếu cần đặt id vào chỗ cụ thể.</span>
          </label>
        </div>
        <div className="dev-form-actions">
          <button type="button" className="btn btn-primary btn-sm" onClick={create} disabled={busy || text.trim() === ''}>{busy ? 'Đang tạo…' : 'Tạo QR'}</button>
          {text.trim() === '' && <span className="dev-hint">Cần có response trước.</span>}
        </div>
        {error && <p className="dev-msg error">{error}</p>}
        {result && (
          <div className="dev-qr">
            <img src={result.qr} alt="QR mở mini app preview" width={180} height={180} />
            <div>
              <p className="dev-muted">Hết hạn lúc <b>{formatTime(result.created.expiresAt)}</b>{result.masked > 0 && <> · đã che {result.masked} giá trị nhạy cảm</>}</p>
              <input className="dev-qr-link" readOnly value={result.link} onFocus={e => e.currentTarget.select()} aria-label="Link preview" />
              <button type="button" className="btn btn-outline btn-sm" onClick={copy}>{copied ? 'Đã copy' : 'Copy link'}</button>
              <p className="dev-hint">snapshotId: <code>{result.created.id}</code></p>
            </div>
          </div>
        )}
      </div>
    </details>
  )
}
