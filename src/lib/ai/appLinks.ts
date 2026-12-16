import { HELPER_SITE } from '../helper/protocol'

/** Pages that are not a module tab. */
const OTHER_PAGES = ['/', '/setup', '/profile', '/members', '/miniapp/feedback/log', '/miniapp/feedback/cornerstone']
const RUNS = '/automation/runs'
const RUN_RE = /^\/automation\/runs\/[\w-]{1,80}$/

/** The pages an answer may link to: a module's pages count as soon as the module is registered with them. */
export const appPages = (modules: Array<{ tabs: Array<{ to: string }> }>): string[] =>
  [...new Set([...OTHER_PAGES, ...modules.flatMap(m => m.tabs.map(tab => tab.to.split('?')[0]))])]

/**
 * What may follow "?" in a link the AI writes. What it read can steer it, and some addresses do something as soon as
 * they open (/miniapp/debug?start=new makes a session), so only keys that choose what is shown are kept.
 */
const QUERY_KEYS: Record<string, string[]> = {
  '/cornerstone/docs': ['doc', 'pkg', 'version'], '/cornerstone/tools': ['tab'], '/cornerstone/dev-tools': ['tab'],
  '/automation': ['pkg', 'plat', 'case'], [RUNS]: ['pkg', 'plat', 'case'], '/automation/guide': ['plat'],
}
const VALUE_RE = /^[\w.@/-]{1,80}$/

/** The path to open inside the app; null when the address is not one of `pages`. */
export function appPath(href: string | undefined, pages: string[], here = typeof location === 'undefined' ? HELPER_SITE : location.origin): string | null {
  if (!href || !/^(\/|https?:\/\/)/i.test(href)) return null
  let url: URL
  try { url = new URL(href, here) } catch { return null }
  if ((url.origin !== here && url.origin !== HELPER_SITE) || url.username || url.password) return null
  const path = url.pathname.replace(/\/+$/, '') || '/'
  if (!pages.includes(path) && !(pages.includes(RUNS) && RUN_RE.test(path))) return null
  const kept = new URLSearchParams([...url.searchParams].filter(([key, value]) => QUERY_KEYS[path]?.includes(key) && VALUE_RE.test(value))).toString()
  return `${path}${kept && `?${kept}`}${/^#[\w-]{1,80}$/.test(url.hash) ? url.hash : ''}`
}
