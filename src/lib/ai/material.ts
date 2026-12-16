// Finds the App Hub text that goes with a question, in the browser: the page always has the newest text, whatever the
// age of the helper, and knows what the person may open.
import { MODULE_DEFS } from '../../modules/registry'
import { LEVEL_LABEL, ROLE_LABEL } from '../hubApi'
import { buildMaterial, type Question, type Sources } from './knowledge'

const DOC_MS = 4_000
const docs = new Map<string, Promise<string | null>>()

async function load(file: string): Promise<string | null> {
  const res = await fetch(`/docs/${file}`, { signal: AbortSignal.timeout(DOC_MS) })
  // A missing file is answered with the page itself
  if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) return null
  return res.text()
}

// Globs, not imports: the build still works, without this topic, when the file is not there
const guides = import.meta.glob<() => Promise<unknown>>('../automation/setupGuide.ts')
const readmes = import.meta.glob<() => Promise<string>>('../../../packages/app-hub-helper/README.md', { query: '?raw', import: 'default' })
const first = async <T>(files: Record<string, () => Promise<T>>): Promise<T | null> => await Object.values(files)[0]?.() ?? null

const sources: Sources = {
  modules: MODULE_DEFS, levels: LEVEL_LABEL, roles: ROLE_LABEL,
  doc: file => {
    const known = docs.get(file)
    if (known) return known
    const going = load(file).catch(() => null).then(text => { if (text === null) docs.delete(file); return text })
    docs.set(file, going)
    return going
  },
  guide: () => first(guides),
  helper: () => first(readmes),
}

/** Never throws and never holds a question up for long: without the text, the AI just knows less. */
export const findMaterial = (q: Question): Promise<string> => buildMaterial(q, sources).catch(() => '')
