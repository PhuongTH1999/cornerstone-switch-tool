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
    <details className="dev-live">
      <summary>Tạo QR preview</summary>
      <p className="dev-muted">
        Gửi layout (đã bóc <code>data</code> và che session, userID, agent_id, phone) lên server, lưu 24 giờ. QR và link chỉ chứa <code>snapshotId</code>, không chứa layout hay dữ liệu người dùng.
      </p>
      <div className="dev-grid">
        <label className="dev-field">
          <span>env</span>
          <select value={env} onChange={e => onMetaChange({ env: e.target.value as SnapshotMeta['env'] })}>{SNAPSHOT_ENVS.map(v => <option key={v} value={v}>{v}</option>)}</select>
        </label>
        <label className="dev-field">
          <span>appVersion</span>
          <input value={appVersion} onChange={e => onMetaChange({ appVersion: e.target.value })} spellCheck={false} autoComplete="off" />
        </label>
      </div>
      <label className="dev-field">
        <span>Link mini app preview (PLACEHOLDER)</span>
        <input value={baseUrl} onChange={e => changeUrl(e.target.value)} spellCheck={false} />
        <small>Mặc định là DEFAULT_MINI_APP_URL (đang là mini app SDUI). Mini app preview layout nằm ở repo khác và chưa có: thay bằng link thật khi có. Dùng <code>{'{snapshotId}'}</code> nếu cần đặt id vào chỗ cụ thể.</small>
      </label>
      <div className="dev-actions">
        <button className="dev-btn active" onClick={create} disabled={busy || text.trim() === ''}>{busy ? 'Đang tạo...' : 'Tạo QR'}</button>
      </div>
      {error && <p className="dev-warning error">{error}</p>}
      {result && (
        <div className="dev-qr">
          <img src={result.qr} alt="QR mở mini app preview" width={200} height={200} />
          <div>
            <p className="dev-muted">Hết hạn: <b>{formatTime(result.created.expiresAt)}</b>{result.masked > 0 && <> · đã che {result.masked} giá trị nhạy cảm</>}</p>
            <input className="dev-qr-link" readOnly value={result.link} onFocus={e => e.currentTarget.select()} />
            <div className="dev-actions"><button className="dev-btn" onClick={copy}>{copied ? 'Đã copy' : 'Copy link'}</button></div>
            <small className="dev-muted">snapshotId: <code>{result.created.id}</code></small>
          </div>
        </div>
      )}
    </details>
  )
}
