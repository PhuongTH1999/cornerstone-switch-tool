import { useSyncExternalStore } from 'react'
import { MODULE_DEFS } from '../../modules/registry'

/**
 * The AI panel is one for all of App Hub: the button in the top bar and the hints on pages talk to it through here.
 * draft: a sentence to put in the message box when it opens (the Webadmin setup sentence); nonce makes the same one land again.
 * needsSetup: the AI runs here but Webadmin is not ready, so the top-bar button asks for attention.
 * connected: an AI is connected, shown as a dot on the button.
 * setupShown: the page already shows what is missing on the machine, so the button does not ask too.
 * helperDialog: the dialog that connects this browser to App Hub Helper, and where it was opened from.
 */
export interface AiPanelState { open: boolean, draft: string | null, nonce: number, needsSetup: boolean, connected: boolean, setupShown: boolean, helperDialog: 'panel' | 'page' | null }

let state: AiPanelState = { open: false, draft: null, nonce: 0, needsSetup: false, connected: false, setupShown: false, helperDialog: null }
const listeners = new Set<() => void>()

function set(next: Partial<AiPanelState>) {
  state = { ...state, ...next }
  listeners.forEach(fn => fn())
}

export function openAiPanel(opts: { draft?: string } = {}) {
  set({ open: true, ...(opts.draft ? { draft: opts.draft, nonce: state.nonce + 1 } : {}) })
}
export const closeAiPanel = () => set({ open: false })
export const toggleAiPanel = () => set({ open: !state.open })
export const openHelperDialog = (from: 'panel' | 'page') => set({ helperDialog: from })
export const closeHelperDialog = () => set({ helperDialog: null })
export const setAiFlags = (flags: Pick<Partial<AiPanelState>, 'needsSetup' | 'connected' | 'setupShown'>) => {
  if ((Object.keys(flags) as (keyof typeof flags)[]).some(key => flags[key] !== state[key])) set(flags)
}

export function useAiPanel(): AiPanelState {
  return useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn) }, () => state)
}

const OTHER_PAGES: Record<string, string> = { '/': 'Trang chủ', '/members': 'Thành viên & quyền', '/profile': 'Tài khoản và quyền', '/setup': 'Dev setup' }

/** "Miniapp · Log feedback": where the person is, for the panel and for the AI. */
export function pageLabel(pathname: string): string {
  const path = pathname.replace(/\/+$/, '') || '/'
  if (OTHER_PAGES[path]) return OTHER_PAGES[path]
  const mod = MODULE_DEFS.find(m => m.basePath && (path === m.basePath || path.startsWith(`${m.basePath}/`)))
  if (!mod) return 'App Hub'
  // The longest tab path that starts the address wins: /miniapp/feedback/log is still Log feedback
  const tab = [...mod.tabs]
    .filter(t => path === t.to || (!t.end && path.startsWith(`${t.to}/`)))
    .sort((a, b) => b.to.length - a.to.length)[0]
  return tab ? `${mod.name} · ${tab.label}` : mod.name
}
