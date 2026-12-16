// Who is on the helper's port? Asked before anything else starts or installs. Whatever answers is not trusted: it gets one
// plain GET with no token or code in it, and only a few checked fields of a short answer are used.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { HELPER_APP, HELPER_ORIGINS, HELPER_STATUS_PATH } from '../../../src/lib/helper/protocol'

const ASK_MS = 2_000
const MAX_ANSWER = 4_096

/**
 * free: nobody. same: this very build, open to the same pages. other: App Hub Helper, but another build, or one that does
 * not let this page in. taken: some other program.
 */
export type Running = { kind: 'free' | 'same' | 'taken' } | { kind: 'other', version: string }

/** Names this build by its own file, so the npx package and the one yarn dev builds are told apart too. */
export function ownBuild(file: string): string {
  try { return createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 12) } catch { return '' }
}

export function whoIsRunning(port: number, own: { version: string, build: string }, page: string = HELPER_ORIGINS[0]): Promise<Running> {
  return new Promise(resolve => {
    let text = ''
    const end = (r: Running) => { clearTimeout(timer); resolve(r); asking.destroy() }
    const asking = request({ host: '127.0.0.1', port, path: HELPER_STATUS_PATH, headers: { Origin: page }, agent: false }, res => {
      res.setEncoding('utf8')
      res.on('data', (chunk: string) => { text += chunk; if (text.length > MAX_ANSWER) end({ kind: 'taken' }) })
      res.on('end', () => {
        let a: Record<string, unknown> = {}
        try { a = Object(JSON.parse(text)) as Record<string, unknown> } catch { /* not the helper */ }
        // Older helpers refuse a page they do not know with exactly this
        if (res.statusCode === 403 && a.error === 'origin_not_allowed') return end({ kind: 'other', version: '' })
        if (res.statusCode !== 200 || a.app !== HELPER_APP) return end({ kind: 'taken' })
        const version = typeof a.version === 'string' && /^\d{1,4}(\.\d{1,4}){2}$/.test(a.version) ? a.version : ''
        end(own.build && a.build === own.build && version === own.version ? { kind: 'same' } : { kind: 'other', version })
      })
      res.on('error', () => end({ kind: 'taken' }))
    })
    const timer = setTimeout(() => end({ kind: 'taken' }), ASK_MS)
    asking.on('error', (err: NodeJS.ErrnoException) => end({ kind: err.code === 'ECONNREFUSED' ? 'free' : 'taken' }))
    asking.end()
  })
}
