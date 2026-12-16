// Bundles the helper into one file that needs nothing installed. esbuild comes from the repo's own node_modules.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = path => fileURLToPath(new URL(path, import.meta.url))
const { version } = JSON.parse(readFileSync(here('package.json'), 'utf8'))

await build({
  entryPoints: [here('src/cli.ts')],
  outfile: here('dist/app-hub-helper.cjs'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  banner: { js: '#!/usr/bin/env node' },
  alias: { '@anthropic-ai/sdk': here('src/noApiKeys.ts') },
  define: { HELPER_VERSION: JSON.stringify(version) },
  logLevel: 'info',
})
