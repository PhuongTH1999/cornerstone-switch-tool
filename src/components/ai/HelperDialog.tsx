import { useEffect, useRef, useState, type FormEvent } from 'react'
import { linkText } from '../../lib/helper/text'
import { checkHelper, loopbackPermission, pairHelper, type HelperLink } from '../../lib/helper/link'
import { HELPER_COMMAND, PAIR_CODE_LENGTH, cleanPairCode } from '../../lib/helper/protocol'
import Icon from '../Icon'
import CommandLine from './CommandLine'

type Step = 'command' | 'waiting' | 'code'

/** Connects this browser to App Hub Helper: the command, the browser's question, the code in the Terminal. */
export default function HelperDialog({ title, onClose, onPaired }: { title: string, onClose: () => void, onPaired: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const connect = useRef<HTMLButtonElement>(null)
  const codeBox = useRef<HTMLInputElement>(null)
  const asking = useRef<AbortController | null>(null)
  const [step, setStep] = useState<Step>('command')
  /** The browser is about to ask, or may be */
  const [prompts, setPrompts] = useState(false)
  const [trouble, setTrouble] = useState<HelperLink | null>(null)
  const [code, setCode] = useState('')
  const [pairing, setPairing] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
    return () => asking.current?.abort()
  }, [])
  useEffect(() => {
    if (step === 'code') codeBox.current?.focus()
    else if (step === 'command') connect.current?.focus()
    else dialog.current?.focus()
  }, [step])

  // close() gives the focus back to the button that opened the dialog
  const close = () => dialog.current?.close()
  const paired = () => { close(); onPaired() }

  const ask = async () => {
    const controller = new AbortController()
    asking.current = controller
    setTrouble(null)
    const permission = await loopbackPermission()
    setPrompts(permission === 'prompt')
    setStep('waiting')
    const link = await checkHelper({ click: true, signal: controller.signal })
    if (controller.signal.aborted) return
    if (link === 'ready') return paired()
    if (link === 'code' || link === 'revoked') { setCode(''); setError(''); setStep('code'); return }
    setTrouble(link)
    setStep('command')
  }
  const stopAsking = () => { asking.current?.abort(); setStep('command') }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const clean = cleanPairCode(code)
    if (!clean || pairing) return
    setPairing(true)
    setError('')
    const result = await pairHelper(clean)
    setPairing(false)
    if (result.ok) return paired()
    setError(result.message)
    setCode('')
    codeBox.current?.focus()
  }

  const say = trouble && linkText(trouble)

  return (
    <dialog ref={dialog} tabIndex={-1} className={`ai-dialog hp-dialog${step === 'waiting' ? ' is-waiting' : ''}`} aria-labelledby="hp-title" onClose={onClose}>
      {step === 'waiting' ? (
        <div className="hp-wait" role="status">
          <span className="wa-spin hp-spin" aria-hidden="true" />
          <div>
            <b id="hp-title">{prompts ? 'Chọn Cho phép ở góc trên bên trái' : 'Đang tìm helper trên máy bạn…'}</b>
            <span className="fl-muted">{prompts ? 'Chỉ hỏi một lần cho trình duyệt này.' : 'Nếu trình duyệt hỏi quyền, chọn Cho phép.'}</span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={stopAsking}>Huỷ</button>
        </div>
      ) : (
        <div className="ai-dialog-head">
          <span className="ai-logo ai-logo-claude_code" aria-hidden="true">C</span>
          <h2 id="hp-title">{step === 'code' ? 'Nhập mã trong Terminal' : title}</h2>
          <button type="button" className="ai-icon-btn" onClick={close} aria-label="Đóng"><Icon name="close" size={16} /></button>
        </div>
      )}

      {step === 'command' && (
        <>
          <ol className="hp-steps">
            <li>
              <b>Mở Terminal, dán lệnh này</b>
              <CommandLine command={HELPER_COMMAND} />
              <span className="fl-muted">Không cần tải repo. Máy cần có Node.js và Claude Code đã đăng nhập. Nếu npx báo không tìm thấy gói: máy chưa trỏ @momo-platform về kho Nexus của MoMo.</span>
            </li>
            <li>
              <b>Thấy mã {PAIR_CODE_LENGTH} số trong Terminal thì bấm Kết nối</b>
              <span className="fl-muted">Trình duyệt có thể hỏi quyền kết nối tới máy bạn: chọn Cho phép.</span>
            </li>
          </ol>
          {say && (
            <div className="hp-problem" role="alert">
              <b>{trouble === 'off' ? 'Chưa thấy helper trên máy này' : say.title}</b>
              <span>{trouble === 'off' ? `Chạy lệnh ở bước 1, đợi hiện mã ${PAIR_CODE_LENGTH} số, rồi bấm Kết nối.` : say.text.replace('Thử lại', 'Kết nối')}</span>
              {trouble === 'old_helper' && say.command && <CommandLine command={say.command} />}
            </div>
          )}
          <p className="fl-muted ai-note">Dùng tốt nhất trên Chrome hoặc Edge. Safari chưa được kiểm chứng.</p>
          <div className="ai-dialog-foot">
            <button type="button" className="btn btn-ghost" onClick={close}>Để sau</button>
            {say?.action === 'reload'
              ? <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>{say.button}</button>
              : <button ref={connect} type="button" className="btn btn-primary" onClick={() => void ask()}>Kết nối</button>}
          </div>
        </>
      )}

      {step === 'code' && (
        <form className="hp-code-form" onSubmit={event => void submit(event)}>
          <label htmlFor="hp-code">Mã {PAIR_CODE_LENGTH} số chứng minh helper này là của bạn.</label>
          <input ref={codeBox} id="hp-code" className="hp-code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" spellCheck={false}
            value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, PAIR_CODE_LENGTH))}
            aria-describedby={error ? 'hp-code-error hp-code-only hp-code-help' : 'hp-code-only hp-code-help'} aria-invalid={!!error} readOnly={pairing} />
          {error && <p id="hp-code-error" className="hp-code-error" role="alert">{error}</p>}
          <p id="hp-code-only" className="hp-text">Chỉ nhập mã đang hiện trong cửa sổ Terminal của chính bạn, ngay lúc này.</p>
          <p id="hp-code-help" className="fl-muted ai-note">Không thấy mã? Kiểm tra cửa sổ Terminal còn mở, hoặc chạy lại lệnh để lấy mã mới.</p>
          <div className="ai-dialog-foot">
            <button type="button" className="btn btn-ghost" onClick={() => { setTrouble(null); setStep('command') }}>Quay lại</button>
            <button type="submit" className="btn btn-primary" disabled={code.length !== PAIR_CODE_LENGTH || pairing}>{pairing ? 'Đang kiểm tra…' : 'Xác nhận'}</button>
          </div>
        </form>
      )}
    </dialog>
  )
}
