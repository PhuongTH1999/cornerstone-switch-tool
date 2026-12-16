// "Run this command?" in the terminal. The page can press Cho phép by itself if its code is ever tampered with; it cannot
// type here, so commands that change the machine wait for the person's own y.
import type { TerminalAnswer } from '../../../server/aiProxy'

export const CONFIRM_TIMEOUT_MS = 2 * 60_000
/** Keys pressed just as a question appears were meant for something else. */
const SETTLE_MS = 500

export interface ConfirmOptions {
  /** Is there a window the person can read and type in? Without one the answer is always no. */
  canAsk: boolean
  say: (text: string) => void
  timeoutMs?: number
  settleMs?: number
}

export class TerminalConfirm {
  private waiting: ((answer: TerminalAnswer) => void) | null = null
  private shownAt = 0
  /** One question at a time, so a y never answers two. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly o: ConfirmOptions) {}

  readonly ask = (command: string, signal: AbortSignal): Promise<TerminalAnswer> => {
    if (!this.o.canAsk) return Promise.resolve('unavailable')
    const next = this.queue.then(() => this.show(command, signal))
    this.queue = next
    return next
  }

  /** A question of the helper itself, for something the person started in this terminal. */
  async question(text: string, signal: AbortSignal): Promise<boolean> {
    if (!this.o.canAsk) return false
    return await this.put(`${text} Gõ y rồi Enter để đồng ý, chỉ bấm Enter là không. [y/N]`, signal, { yes: '', no: '', timeout: 'Không có trả lời nên không làm.', gone: '' }) === 'yes'
  }

  private show(command: string, signal: AbortSignal): Promise<TerminalAnswer> {
    return this.put(`\nApp Hub xin chạy lệnh này trên máy bạn:\n\n    ${command}\n\nGõ y rồi Enter để chạy. Chỉ bấm Enter là không chạy. [y/N]`, signal,
      { yes: 'Đang chạy…', no: 'Không chạy.', timeout: 'Không có trả lời. Không chạy.', gone: 'App Hub đã dừng yêu cầu này. Không chạy.' })
  }

  private put(text: string, signal: AbortSignal, notes: Record<'yes' | 'no' | 'timeout' | 'gone', string>): Promise<TerminalAnswer> {
    if (signal.aborted) return Promise.resolve('no')
    return new Promise(resolve => {
      const end = (answer: TerminalAnswer, note: string) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', gone)
        this.waiting = null
        if (note) this.o.say(note)
        resolve(answer)
      }
      const gone = () => end('no', notes.gone)
      const timeoutMs = this.o.timeoutMs ?? CONFIRM_TIMEOUT_MS
      const timer = setTimeout(() => end('timeout', notes.timeout), timeoutMs)
      signal.addEventListener('abort', gone, { once: true })
      this.shownAt = Date.now()
      this.waiting = answer => end(answer, answer === 'yes' ? notes.yes : notes.no)
      this.o.say(text)
    })
  }

  /** One line typed in the terminal. True while a question is open, so the line means nothing else. */
  typed(line: string): boolean {
    if (!this.waiting) return false
    if (Date.now() - this.shownAt < (this.o.settleMs ?? SETTLE_MS)) return true
    this.waiting(/^y(es)?$/i.test(line.trim()) ? 'yes' : 'no')
    return true
  }
}
