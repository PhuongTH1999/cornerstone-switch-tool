import type { AskItem } from '../../components/ai/AskCard'
import type { AiProvider, WebadminSim } from './aiRules'
import type { TeamProvider } from './teamRules'

/** The AI a conversation belongs to. Each one is another company or account, so a conversation never changes hands. */
export type ChatAi = `team:${TeamProvider}` | `own:${AiProvider}`

export type Item =
  | { kind: 'me', text: string }
  | { kind: 'ai', text: string }
  | { kind: 'note', text: string }
  | { kind: 'tool', id: string, label: string, title: string, brief: string, progress: string, state: 'run' | 'ok' | 'fail', summary: string }
  | AskItem
  /** retry: the question to send again from the Thử lại button. */
  | { kind: 'error', text: string, retry?: string }

export interface Talk { chatId: string, items: Item[], ai: ChatAi | null }
export const newTalk = (): Talk => ({ chatId: crypto.randomUUID(), items: [], ai: null })

// The conversation survives moving between pages and closing the panel (not a reload).
// parked: on the web, the conversation of the AI not in use, so switching never mixes or loses the two
export const memory: Talk & { sim: WebadminSim | null, parked: Talk | null } = { ...newTalk(), sim: null, parked: null }

/** Signed out: nothing of the conversation stays for whoever uses this browser next. */
export function clearChats(): void { Object.assign(memory, newTalk(), { sim: null, parked: null }) }

let owner: string | null = null
/** Who is signed in now. Another account than before starts with no conversation. */
export function setChatOwner(email: string | null): void {
  if (email !== owner) clearChats()
  owner = email
}
