// "Run this command?" in the terminal. The page can press Cho phép by itself if its code is ever tampered with; it cannot
// type here, so commands that change the machine wait for the person's own y.
import type { TerminalAnswer } from '../../../server/aiProxy'

export const CONFIRM_TIMEOUT_MS = 2 * 60_000

export interface ConfirmOptions {
  /** Is there a window the person can read and type in? Without one the answer is always no. */
  canAsk: boolean
  say: (text: string) => void
  timeoutMs?: number
}

export class TerminalConfirm {
  private waiting: ((answer: TerminalAnswer) => void) | null = null
  /** One question at a time, so a y never answers two. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly o: ConfirmOptions) {}

  readonly ask = (command: string, signal: AbortSignal): Promise<TerminalAnswer> => {
    if (!this.o.canAsk) return Promise.resolve('unavailable')
    const next = this.queue.then(() => this.show(command, signal))
    this.queue = next
    return next
  }

  private show(command: string, signal: AbortSignal): Promise<TerminalAnswer> {
    if (signal.aborted) return Promise.resolve('no')
    return new Promise(resolve => {
      const end = (answer: TerminalAnswer, note: string) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', gone)
        this.waiting = null
        this.o.say(note)
        resolve(answer)
      }
      const gone = () => end('no', 'App Hub đã dừng yêu cầu này. Không chạy.')
      const timeoutMs = this.o.timeoutMs ?? CONFIRM_TIMEOUT_MS
      const timer = setTimeout(() => end('timeout', 'Không có trả lời. Không chạy.'), timeoutMs)
      signal.addEventListener('abort', gone, { once: true })
      this.waiting = answer => end(answer, answer === 'yes' ? 'Đang chạy…' : 'Không chạy.')
      this.o.say(`\nApp Hub xin chạy lệnh này trên máy bạn:\n\n    ${command}\n\nGõ y rồi Enter để chạy. Chỉ bấm Enter là không chạy. [y/N]`)
    })
  }

  /** One line typed in the terminal. True when it answered a question, so it means nothing else. */
  typed(line: string): boolean {
    if (!this.waiting) return false
    this.waiting(/^y(es)?$/i.test(line.trim()) ? 'yes' : 'no')
    return true
  }
}
