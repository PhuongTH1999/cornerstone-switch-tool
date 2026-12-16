import { useState } from 'react'

/** The AI in use cannot answer. Another one is only used after a click, in a new conversation. */
export default function AiOff({ title, text, keptChat, others, onRetry }: { title: string, text: string, keptChat: boolean, others: Array<{ name: string, use: () => void }>, onRetry: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false)
  return (
    <section className="panel ai-card hp-trouble" role="group" aria-label={title}>
      <div className="hp-trouble-head" role="alert"><span className="hp-mark is-warn" aria-hidden="true">!</span><b>{title}</b></div>
      <p className="hp-text">{text}{keptChat && others.length > 0 && ' Đổi AI sẽ mở cuộc trò chuyện mới, nội dung ở đây không gửi sang đó.'}</p>
      <div className="ai-actions">
        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => { setBusy(true); void onRetry().finally(() => setBusy(false)) }}>{busy ? 'Đang kiểm tra…' : 'Thử lại'}</button>
        {others.map(o => <button key={o.name} type="button" className="btn btn-outline btn-sm" onClick={o.use}>Dùng {o.name}</button>)}
      </div>
    </section>
  )
}
