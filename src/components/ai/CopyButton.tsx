import { useEffect, useRef, useState } from 'react'
import { copyText } from '../../lib/clipboard'

/** Copies text and says for a moment whether it worked. */
export default function CopyButton({ text, label = 'Chép', name, className = 'btn btn-sm' }: { text: string, label?: string, name?: string, className?: string }) {
  const [said, setSaid] = useState<'' | 'Đã chép' | 'Không chép được'>('')
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    setSaid(await copyText(text).then(() => 'Đã chép' as const, () => 'Không chép được' as const))
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setSaid(''), 2000)
  }
  return <button type="button" className={className} onClick={() => void copy()} aria-label={name}><span aria-live="polite">{said || label}</span></button>
}
