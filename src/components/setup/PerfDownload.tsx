import { useCallback, useState } from 'react'
import API_BASE_URL from '../../config/api'
import { loadMomoPerf, saveFile } from '../../lib/helper/momoPerf'
import { readToken } from '../../lib/hubApi'
import CopyButton from '../ai/CopyButton'

/** card: where the button was pressed; only that card shows how it went. sha256: set once the file is saved. */
export interface PerfLoad { card: string, busy: boolean, sha256: string, error: string, start: (card: string) => void }

/** One download for the whole page. The check code stays until the page is left, to be copied again. */
export function usePerfDownload(): PerfLoad {
  const [state, setState] = useState({ card: '', busy: false, sha256: '', error: '' })
  const start = useCallback((card: string) => {
    setState({ card, busy: true, sha256: '', error: '' })
    loadMomoPerf(API_BASE_URL, readToken()).then(file => { saveFile(file); return file.sha256 }).then(
      sha256 => setState({ card, busy: false, sha256, error: '' }),
      (e: Error) => setState({ card, busy: false, sha256: '', error: e.message }),
    )
  }, [])
  return { ...state, start }
}

export default function PerfDownload({ card, load }: { card: string, load: PerfLoad }) {
  const { busy, sha256, error, start } = load
  const here = load.card === card
  return (
    <div className="setup-perf">
      <div>
        <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => start(card)}>{busy && here ? 'Đang tải…' : 'Tải momo-perf'}</button>
        {here && sha256 && <CopyButton text={sha256} label="Chép mã kiểm tra" className="btn btn-primary btn-sm" />}
        {here && error ? <span className="setup-perf-error" role="alert">{error}</span>
          : <span role="status">{here && sha256 ? 'Dán mã vào Terminal để cài.' : 'Chạy lệnh trên trước, rồi tải file này.'}</span>}
      </div>
      {here && sha256 && <p>Mã SHA-256: <code>{sha256}</code></p>}
    </div>
  )
}
