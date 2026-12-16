import { useEffect, useRef, useState } from 'react'
import { copyText } from '../../lib/clipboard'

/** A command to run in the Terminal, with a copy button. */
export default function CommandLine({ command }: { command: string }) {
  const [said, setSaid] = useState<'' | 'Đã chép' | 'Không chép được'>('')
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    setSaid(await copyText(command).then(() => 'Đã chép' as const, () => 'Không chép được' as const))
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setSaid(''), 2000)
  }
  return (
    <div className="hp-cmd">
      <code>{command}</code>
      <button type="button" className="btn btn-sm" onClick={() => void copy()} aria-label={`Chép lệnh ${command}`}><span aria-live="polite">{said || 'Chép'}</span></button>
    </div>
  )
}
