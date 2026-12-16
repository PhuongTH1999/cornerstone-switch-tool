// The package App Hub serves: what is in it, and that its address is right. `npm pack` works offline.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { build, createServer, type Plugin } from 'vite'
import { helperDev, helperPackage, packHelper } from '../server/helperPackage'
import { HELPER_COMMAND, HELPER_ORIGINS, HELPER_PROBLEM, LOCAL_HELPER, helperCommands, helperFile, setupCommand } from '../src/lib/helper/protocol'

const folder = join(process.cwd(), 'packages', 'app-hub-helper')

test('the package holds three files, no source map, nothing of this machine', async () => {
  const made = await packHelper(folder)
  const { version } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { version: string }
  assert.equal(made.fileName, helperFile(version, made.id))
  assert.match(made.id, /^[0-9a-f]{10}$/)
  assert.equal((await packHelper(folder)).id, made.id, 'same content, same address')

  const dir = mkdtempSync(join(tmpdir(), 'helper-package-'))
  try {
    writeFileSync(join(dir, 'p.tgz'), made.data)
    const tar = (...args: string[]) => execFileSync('tar', args, { cwd: dir, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    assert.deepEqual(tar('tzf', 'p.tgz').trim().split('\n').sort(), ['package/README.md', 'package/dist/app-hub-helper.cjs', 'package/package.json'])
    const all = tar('xzOf', 'p.tgz')
    assert.ok(!all.includes('sourceMappingURL') && !all.includes(homedir()) && !all.includes(process.cwd()))
    // Open to anyone with the link: a new internal address has to be a decision, not an accident
    const hosts = [...new Set(all.match(/[a-z0-9-]*(?:\.[a-z0-9-]+)*\.?(?:mservice\.(?:com\.vn|io)|momocdn\.net)/g))].sort()
    assert.deepEqual(hosts, ['.momocdn.net', 'artifacts.mservice.com.vn', 'cdn.mservice.com.vn', 'img.mservice.com.vn', 'img.mservice.io', 'momocdn.net', 'static.momocdn.net'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('commands point at App Hub over https, and a missing package is not answered with the page', () => {
  const { version } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { version: string }
  const c = helperCommands({ build: 'abc' })
  assert.equal(c.start, `npx ${HELPER_ORIGINS[0]}/app-hub-helper-${version}-abc.tgz`)
  assert.equal(c.setup('android'), `command -v npx >/dev/null || open "https://nodejs.org" ; ${c.start} setup android`)
  assert.equal(c.remove, `${c.start} remove`)
  assert.equal(c.problem, '')
  const { rewrites } = JSON.parse(readFileSync('vercel.json', 'utf8')) as { rewrites: Array<{ source: string, destination: string }> }
  const page = new RegExp(`^${rewrites.find(r => r.destination === '/index.html')!.source}$`)
  assert.ok(page.test('/setup') && page.test('/') && !page.test(`/${helperFile('0.1.0', 'abc')}`) && !page.test('/api/team-ai'))
})

test('yarn dev: its own helper for the address the page is open at; no command when that cannot work', () => {
  const page = 'http://localhost:5199'
  const c = helperCommands({ local: { file: '/a/dist/x.cjs', ok: true }, page })
  assert.equal(c.start, 'node /a/dist/x.cjs --origin http://localhost:5199')
  assert.equal(c.setup('all'), 'command -v node >/dev/null || open "https://nodejs.org" ; node /a/dist/x.cjs setup all --origin http://localhost:5199')
  assert.equal(helperCommands({ local: { file: "/a b/it's/x.cjs", ok: true }, page }).start, `node '/a b/it'\\''s/x.cjs' --origin http://localhost:5199`)
  // Not built, opened from another machine, a web build without its package: words instead of a command
  for (const none of [helperCommands({ local: { file: '/a', ok: false }, page }), helperCommands({ local: { file: '/a', ok: true }, page: 'http://192.168.1.5:5173' }), helperCommands({ local: { file: '/a', ok: true }, page: 'http://localhost.evil.example' }), helperCommands({ page: HELPER_ORIGINS[0] }), helperCommands({ build: '' })]) {
    assert.deepEqual([none.start, none.setup('all'), none.remove], ['', '', ''])
    assert.ok(none.problem)
  }
  assert.deepEqual([HELPER_COMMAND, setupCommand('all'), !!HELPER_PROBLEM], ['', '', true], 'tests have neither')
})

test('the command in zsh and bash, with and without Node.js, also from a folder with odd characters', () => {
  const dir = mkdtempSync(join(tmpdir(), "helper cmd 'x' "))
  try {
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'open'), `#!/bin/sh\necho "OPEN $*"\n`); chmodSync(join(bin, 'open'), 0o755)
    writeFileSync(join(dir, 'x.cjs'), '')
    const command = helperCommands({ local: { file: join(dir, 'x.cjs'), ok: true }, page: 'http://localhost:5199' }).setup('all')
    for (const shell of ['/bin/zsh', '/bin/bash'].filter(existsSync)) {
      const go = () => spawnSync(shell, ['-c', command], { env: { PATH: bin }, encoding: 'utf8' })
      rmSync(join(bin, 'node'), { force: true })
      const without = go()
      assert.equal(without.stdout, 'OPEN https://nodejs.org\n', shell)
      assert.match(without.stderr, /not found/)
      writeFileSync(join(bin, 'node'), `#!/bin/sh\nfor a in "$@"; do echo "[$a]"; done\n`); chmodSync(join(bin, 'node'), 0o755)
      assert.equal(go().stdout, `[${join(dir, 'x.cjs')}]\n[setup]\n[all]\n[--origin]\n[http://localhost:5199]\n`, shell)
    }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('no address in a command touches a special character: zsh would escape it on paste', () => {
  const local = { file: '/a/dist/x.cjs', ok: true }
  const all = [helperCommands({ build: 'abc' }), ...['http://localhost:5199', 'http://127.0.0.1:5199', 'http://[::1]:5199'].map(page => helperCommands({ local, page }))]
  const bare = (text: string) => text.replace(/"[^"]*"|'[^']*'/g, 'QUOTED').match(/https?:\S*/g) ?? []
  assert.deepEqual(bare('open https://nodejs.org; x'), ['https://nodejs.org;'], 'the one that broke is seen')
  for (const c of all) for (const text of [c.start, c.setup('all'), c.remove]) {
    for (const address of bare(text)) assert.match(address, /^https?:[\w./:-]+$/, text)
    assert.doesNotMatch(text, /["'][;&?|]/, text)
  }
})

/** A page with nothing but the commands on it. */
function site() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'helper-site-')))
  writeFileSync(join(root, 'index.html'), '<html><head></head><body><script type="module" src="/main.ts"></script></body></html>')
  writeFileSync(join(root, 'main.ts'), `import { HELPER_COMMAND, HELPER_PROBLEM, setupCommand } from '/@repo/src/lib/helper/protocol'\nconsole.log(HELPER_COMMAND, HELPER_PROBLEM, setupCommand('all'))\n`)
  const alias = { '/@repo': process.cwd() }
  return { root, configFile: false as const, logLevel: 'silent' as const, resolve: { alias }, plugins: [helperPackage(folder), helperDev(folder)] as Plugin[] }
}

test('a web build names its own package and holds no path of this machine', async () => {
  const config = site()
  try {
    await build({ ...config, build: { outDir: 'out', minify: false } })
    const out = join(config.root, 'out')
    const files = readdirSync(out, { recursive: true, encoding: 'utf8' }).filter(f => /\.(js|html|tgz)$/.test(f))
    const packed = files.find(f => f.endsWith('.tgz'))!
    const text = files.filter(f => !f.endsWith('.tgz')).map(f => readFileSync(join(out, f), 'utf8')).join('\n')
    assert.match(packed, /^app-hub-helper-[\d.]+-[0-9a-f]{10}\.tgz$/)
    assert.ok(text.includes(/-([0-9a-f]{10})\.tgz$/.exec(packed)![1]), 'the page knows the file made with it')
    assert.ok(!text.includes(process.cwd()) && !text.includes(homedir()) && !text.includes(`window.${LOCAL_HELPER}`))
  } finally { rmSync(config.root, { recursive: true, force: true }) }
})

test('yarn dev builds the helper before the page opens and tells the page where it is', async () => {
  const config = site()
  const server = await createServer({ ...config, server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom' })
  try {
    const html = await server.transformIndexHtml('/', '<html><head></head><body></body></html>')
    const told = JSON.parse(new RegExp(`window\\.${LOCAL_HELPER} = (\\{.*?\\})<`).exec(html)![1]) as { file: string, ok: boolean }
    assert.deepEqual(told, { file: join(folder, 'dist', 'app-hub-helper.cjs'), ok: true })
    assert.match(execFileSync(process.execPath, [told.file, '--version'], { encoding: 'utf8' }), /^\d+\.\d+\.\d+\n$/)
  } finally { await server.close(); rmSync(config.root, { recursive: true, force: true }) }
})

test('yarn dev says so when the helper cannot be built', async () => {
  const broken = mkdtempSync(join(tmpdir(), 'helper-broken-'))
  writeFileSync(join(broken, 'a.ts'), 'const = 1')
  writeFileSync(join(broken, 'build.mjs'), `export const outfile = ${JSON.stringify(join(broken, 'x.cjs'))}\nexport const options = { entryPoints: [${JSON.stringify(join(broken, 'a.ts'))}], outfile, logLevel: 'silent' }\n`)
  const config = site()
  const server = await createServer({ ...config, plugins: [helperDev(broken)], server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom' })
  try {
    const told = async () => (await server.transformIndexHtml('/', '<html><head></head></html>')).includes('"ok":true')
    assert.equal(await told(), false)
    writeFileSync(join(broken, 'a.ts'), 'const a = 1')
    for (let i = 0; i < 100 && !await told(); i++) await new Promise(resolve => { setTimeout(resolve, 100) })
    assert.equal(await told(), true, 'and the command comes back once it is fixed')
  } finally { await server.close(); for (const d of [broken, config.root]) rmSync(d, { recursive: true, force: true }) }
})

test('a Node.js that is too old is told so before anything else', () => {
  const old = join(mkdtempSync(join(tmpdir(), 'helper-node-')), 'old.cjs')
  try {
    writeFileSync(old, `Object.defineProperty(process, 'versions', { value: { ...process.versions, node: process.env.AS } })`)
    const as = (version: string) => spawnSync(process.execPath, ['-r', old, join(folder, 'dist', 'app-hub-helper.cjs'), '--version'], { env: { ...process.env, AS: version }, encoding: 'utf8' })
    for (const version of ['16.20.2', '18.10.0']) {
      const r = as(version)
      assert.deepEqual([r.status, r.stdout], [1, ''])
      assert.match(r.stderr, new RegExp(`^Node\\.js ${version}: quá cũ\\. App Hub Helper cần Node\\.js 18\\.11 trở lên`))
    }
    for (const version of ['18.11.0', '22.0.0']) assert.equal(as(version).status, 0)
  } finally { rmSync(join(old, '..'), { recursive: true, force: true }) }
})

test('a deploy leaves secrets behind: vercel reads this file, not .gitignore', () => {
  const lines = readFileSync('.vercelignore', 'utf8').split('\n')
  for (const line of ['.env*', '.*-token', '.claude']) assert.ok(lines.includes(line), line)
})
