// Bundles the helper into one file that needs nothing installed. esbuild comes from the repo's own node_modules.
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const here = path => fileURLToPath(new URL(path, import.meta.url))
const { version, engines } = JSON.parse(readFileSync(here('package.json'), 'utf8'))
const [major, minor] = /^>=(\d+)\.(\d+)$/.exec(engines.node).slice(1).map(Number)

// First in the file, in words every Node.js understands: the rest may already need a newer one
const nodeCheck = `(function () {
  var v = process.versions.node.split('.').map(Number)
  if (v[0] > ${major} || (v[0] === ${major} && v[1] >= ${minor})) return
  console.error('Node.js ' + process.versions.node + ': quá cũ. App Hub Helper cần Node.js ${major}.${minor} trở lên.\\nCài bản mới ở https://nodejs.org rồi chạy lại lệnh này. Chưa cài gì cả.')
  process.exit(1)
})();`

export const outfile = here('dist/app-hub-helper.cjs')
export const options = {
  entryPoints: [here('src/cli.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  // Older than the helper needs, so that the check above can still be read there
  target: 'node12',
  format: 'cjs',
  banner: { js: `#!/usr/bin/env node\n${nodeCheck}` },
  alias: { '@anthropic-ai/sdk': here('src/noApiKeys.ts') },
  define: { HELPER_VERSION: JSON.stringify(version) },
  logLevel: 'info',
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await build(options)
