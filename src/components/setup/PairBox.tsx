import { useEffect, useRef, useState, type FormEvent } from 'react'
import PairCodeInput from '../ai/PairCodeInput'
import { checkHelper, loopbackPermission, pairHelper, type HelperLink } from '../../lib/helper/link'
import { PAIR_CODE_LENGTH, cleanPairCode } from '../../lib/helper/protocol'

/** The code box on the setup page: the same steps as HelperDialog, with the code typed first. */
export default function PairBox({ onProblem }: { onProblem: (link: HelperLink | null) => void }) {
  const box = useRef<HTMLInputElement>(null)
  const asking = useRef<AbortController | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState<'' | 'asking' | 'prompt'>('')
  const [error, setError] = useState('')
  useEffect(() => () => asking.current?.abort(), [])

  const wrong = (message: string) => { setError(message); setCode(''); box.current?.focus() }
  const connect = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const clean = cleanPairCode(code)
    if (!clean) { setError(`Nhập đủ ${PAIR_CODE_LENGTH} số.`); box.current?.focus(); return }
    const controller = new AbortController()
    asking.current = controller
    setError('')
    onProblem(null)
    setBusy(await loopbackPermission() === 'prompt' ? 'prompt' : 'asking')
    const link = await checkHelper({ click: true, signal: controller.signal })
    if (controller.signal.aborted) return
    if (link === 'code' || link === 'revoked') {
      const result = await pairHelper(clean)
      if (controller.signal.aborted) return
      if (!result.ok) wrong(result.message)
    } else if (link !== 'ready') onProblem(link)
    setBusy('')
  }

  return (
    <form className="setup-pair" onSubmit={event => void connect(event)}>
      <label htmlFor="setup-code">Mã {PAIR_CODE_LENGTH} số đang hiện trong Terminal của bạn</label>
      <div>
        <PairCodeInput ref={box} id="setup-code" value={code} onChange={setCode} readOnly={!!busy} aria-invalid={!!error} aria-describedby={error ? 'setup-code-error' : undefined} />
        <button type="submit" className="btn btn-primary" disabled={!!busy}>{busy ? 'Đang kết nối…' : 'Kết nối'}</button>
      </div>
      {busy === 'prompt' && <p role="status">Chọn Cho phép ở góc trên bên trái.</p>}
      {error && <p id="setup-code-error" className="hp-code-error" role="alert">{error}</p>}
    </form>
  )
}
