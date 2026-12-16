// Which Claude Code conversation each App Hub chat continues, so a chat goes on after the helper is restarted.
// Two ids per chat, nothing anyone wrote: the conversation itself stays with Claude Code.
import type { Conversations } from '../../../server/aiProxy'
import { readJson, writePrivateJson } from './privateFile'

const MAX_SAVED = 50
const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]{7,63}$/
const isId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v)

export class SavedConversations implements Conversations {
  private readonly saved = new Map<string, string>()

  constructor(private readonly file: string) {
    const list = (readJson(file) as { chats?: unknown } | null | undefined)?.chats
    if (Array.isArray(list)) for (const c of list as Array<{ chat?: unknown, session?: unknown } | null>) if (isId(c?.chat) && isId(c?.session)) this.saved.set(c.chat, c.session)
  }

  get(chat: string): string | null {
    return this.saved.get(chat) ?? null
  }

  /** null forgets the chat. */
  set(chat: string, session: string | null): void {
    if (this.get(chat) === session) return
    this.saved.delete(chat)
    if (isId(chat) && isId(session)) this.saved.set(chat, session)
    while (this.saved.size > MAX_SAVED) this.saved.delete(this.saved.keys().next().value as string)
    // Not saved: the chat still goes on until the helper stops
    try { writePrivateJson(this.file, { chats: [...this.saved].map(([c, s]) => ({ chat: c, session: s })) }) } catch { /* see above */ }
  }
}
