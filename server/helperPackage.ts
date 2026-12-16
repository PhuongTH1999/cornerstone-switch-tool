// Where the page's commands get App Hub Helper from. The web build makes the package and serves it from App Hub, so
// `npx <address>` needs no registry. yarn dev builds it on this machine and the page runs that file.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import { context, type BuildContext, type BuildOptions } from 'esbuild'
import type { Plugin } from 'vite'
import { LOCAL_HELPER, helperFile, type LocalHelper } from '../src/lib/helper/protocol'

const run = promisify(execFile)

/** `npm pack` bundles the helper first (prepack) and only takes what "files" in its package.json lists. */
export async function packHelper(folder: string): Promise<{ fileName: string, id: string, data: Buffer }> {
  const out = await mkdtemp(join(tmpdir(), 'app-hub-helper-'))
  try {
    await run('npm', ['pack', '--pack-destination', out], { cwd: folder, timeout: 120_000 })
    const made = (await readdir(out)).filter(name => name.endsWith('.tgz'))
    if (made.length !== 1) throw new Error('npm pack không tạo ra đúng 1 gói App Hub Helper')
    const data = await readFile(join(out, made[0]))
    const { version } = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8')) as { version: string }
    const id = createHash('sha256').update(data).digest('hex').slice(0, 10)
    return { fileName: helperFile(version, id), id, data }
  } finally {
    await rm(out, { recursive: true, force: true })
  }
}

const FOLDER = resolve('packages/app-hub-helper')

export function helperPackage(folder = FOLDER): Plugin {
  let made: Awaited<ReturnType<typeof packHelper>> | null = null
  return {
    name: 'app-hub-helper-package',
    apply: 'build',
    async config() {
      made = await packHelper(folder)
      // The page builds its command from this, so it always names the file made in the same build
      return { define: { HELPER_BUILD_ID: JSON.stringify(made.id) } }
    },
    generateBundle() {
      if (made) this.emitFile({ type: 'asset', fileName: made.fileName, source: made.data })
    },
  }
}

/** yarn dev only: keeps the helper built, and tells the page where it is. That path must never reach a web build. */
export function helperDev(folder = FOLDER): Plugin {
  let local: LocalHelper | null = null
  let first: Promise<void> = Promise.resolve()
  let watching: BuildContext | null = null
  return {
    name: 'app-hub-helper-dev',
    apply: 'serve',
    configureServer(server) {
      first = (async () => {
        const { options, outfile } = await import(pathToFileURL(join(folder, 'build.mjs')).href) as { options: BuildOptions, outfile: string }
        local = { file: outfile, ok: false }
        await new Promise<void>((done, failed) => {
          const tell = (ok: boolean, errors: string[]) => {
            const changed = local!.ok !== ok
            local = { file: outfile, ok }
            if (!ok) server.config.logger.error(`App Hub Helper: chưa dựng được.\n${errors.join('\n')}`)
            // The command on the page appears or goes away with the file
            if (changed) server.ws.send({ type: 'full-reload' })
            done()
          }
          context({
            ...options, logLevel: 'silent',
            plugins: [{ name: 'tell', setup: b => b.onEnd(r => tell(!r.errors.length, r.errors.map(e => `${e.location ? `${e.location.file}:${e.location.line}: ` : ''}${e.text}`))) }],
          }).then(c => { watching = c; return c.watch() }).catch(failed)
        })
      })().catch(err => { server.config.logger.error(`App Hub Helper: chưa dựng được. ${err instanceof Error ? err.message : ''}`) })
    },
    async transformIndexHtml() {
      await first
      const value = JSON.stringify(local ?? { file: '', ok: false } satisfies LocalHelper).replace(/</g, '\\u003c')
      return [{ tag: 'script', children: `window.${LOCAL_HELPER} = ${value}`, injectTo: 'head-prepend' }]
    },
    // Also when yarn dev restarts itself after a config change
    async closeBundle() { await first; await watching?.dispose(); watching = null },
  }
}
