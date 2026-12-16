import { KEY_PROVIDERS, type AiProvider } from './aiRules'
import type { ChatAi } from './chatMemory'
import type { AiSource } from './client'
import type { TeamProvider } from './teamRules'

export interface Options {
  /** No local proxy: the own AI is Claude Code, through the helper. */
  web: boolean
  /** The AI of the conversation on screen; null when it is empty. */
  talk: ChatAi | null
  /** What the person picked last; null: never picked. */
  source: AiSource
  chosen: AiProvider | null
  teamChoice: TeamProvider | null
  /** The team AIs that are on for this person; null while that is not known. */
  team: TeamProvider[] | null
  /** Own AIs that are connected; null when the local proxy does not answer. */
  connected: AiProvider[] | null
  /** The local proxy was asked and did not answer. */
  localDown: boolean
}
/** off: the team AI that was picked, or that this conversation belongs to, is no longer on. */
export interface Picked { side: 'team' | 'own', team: TeamProvider | null, own: AiProvider, off: TeamProvider | null }

/**
 * The AI that answers. A conversation stays with its AI, and a pick stays a pick, also while that AI cannot be used:
 * the panel then says so and the person chooses. Only someone who never picked gets the first one that works.
 */
export function pickAi(o: Options): Picked {
  const [side, id] = (o.talk?.split(':') ?? []) as ['team' | 'own' | undefined, string | undefined]
  const wanted = side === 'team' ? id as TeamProvider : o.teamChoice
  const team = wanted ? (o.team?.includes(wanted) ? wanted : null) : o.team?.[0] ?? null
  const own = side === 'own' ? id as AiProvider : o.chosen ?? KEY_PROVIDERS.find(p => o.connected?.includes(p)) ?? 'claude'
  const ownFirst = o.web ? o.source === 'local' && o.chosen === 'claude_code'
    : o.source === 'local' || !(o.localDown || o.teamChoice || o.team?.length)
  return { side: side ?? (ownFirst ? 'own' : 'team'), team, own, off: wanted && !team && o.team ? wanted : null }
}

/** May this conversation go on with that AI? If not, a new one starts and the old text is not sent. */
export const sameAi = (talk: ChatAi | null, ai: ChatAi): boolean => talk === null || talk === ai
