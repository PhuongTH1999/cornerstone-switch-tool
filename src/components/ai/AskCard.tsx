import type { TerminalRefusal } from '../../lib/ai/aiRules'

/**
 * Something the AI wants to do on the machine.
 * open: waits for the person here; sent: allowed here, the machine has not answered yet; terminal: the helper asks
 * once more in its Terminal window; cut: the connection was lost; stopped: the person stopped the answer.
 */
export interface AskItem {
  kind: 'ask', id: string, title: string, detail: string
  state: 'open' | 'sent' | 'terminal' | 'allowed' | 'denied' | 'cut' | 'stopped'
  command?: string
  refusal?: TerminalRefusal
}

/** A question still waiting when the answer ends gets its final state; everything else stays the same object. */
export function settleAsk<T extends { kind: string }>(item: T | AskItem, to: 'cut' | 'stopped'): T | AskItem {
  const ask = item as AskItem
  return ask.kind === 'ask' && (ask.state === 'open' || ask.state === 'sent' || ask.state === 'terminal') ? { ...ask, state: to } : item
}

const REFUSED: Record<TerminalRefusal, string> = {
  no: 'Đã từ chối trong Terminal. Lệnh không chạy.',
  timeout: 'Hết giờ: chưa ai trả lời trong Terminal. Lệnh không chạy.',
  unavailable: 'Helper không có cửa sổ Terminal để hỏi, nên lệnh không chạy. Mở Terminal, chạy lại helper ở đó rồi nhờ AI làm lại.',
}

export function askResult(item: AskItem): string {
  switch (item.state) {
    case 'sent': return 'Đang gửi…'
    case 'allowed': return 'Đã cho phép'
    case 'cut': return 'Đã hết hạn: mất kết nối'
    case 'stopped': return 'Đã dừng'
    default: return item.refusal ? REFUSED[item.refusal] : 'Đã từ chối'
  }
}

export function AskCard({ item, onAnswer }: { item: AskItem, onAnswer: (allow: boolean) => void }) {
  return (
    <div className={`ai-ask is-${item.state}`} role="group" aria-label={item.title}>
      <b>{item.title}</b>
      {item.detail && <span className="fl-muted">{item.detail}</span>}
      {item.state === 'open' ? (
        <div className="ai-actions">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onAnswer(true)}>Cho phép</button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => onAnswer(false)}>Từ chối</button>
        </div>
      ) : item.state === 'terminal' ? (
        <>
          <b>Xác nhận trong Terminal</b>
          <code className="ai-ask-cmd">{item.command}</code>
          <span className="fl-muted">Mở cửa sổ đang chạy helper, xem lại lệnh, gõ y rồi Enter để chạy. Chỉ bấm Enter là từ chối.</span>
        </>
      ) : <span className="fl-muted">{askResult(item)}</span>}
    </div>
  )
}
