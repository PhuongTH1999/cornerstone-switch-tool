// `setup` and GET /helper/setup with stand-ins for every tool on a PATH of their own: nothing is installed or signed in.
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type AddressInfo } from 'node:net'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HELPER_APP, HELPER_ORIGINS, REMOVE_NOTE, helperFile, type SetupFeature, type SetupStatus } from '../src/lib/helper/protocol'

const home = mkdtempSync(join(tmpdir(), 'app-hub-setup-'))
const bin = join(home, 'bin')
const at = (name: string) => join(home, name)

// One program under many names. A tool exists when it has a link in bin; `fail-<package>` makes its install fail.
const FAKE = `#!${process.execPath}
const fs = require('fs'), path = require('path')
const name = path.basename(process.argv[1]), a = process.argv.slice(2), home = ${JSON.stringify(home)}
const has = f => fs.existsSync(path.join(home, f)), read = f => (has(f) ? fs.readFileSync(path.join(home, f), 'utf8') : '')
fs.appendFileSync(path.join(home, 'calls'), [name, ...a].join(' ') + '\\n')
const add = (...tools) => tools.forEach(t => { try { fs.symlinkSync(path.join(home, 'fake.cjs'), path.join(home, 'bin', t)) } catch {} })
fs.mkdirSync(path.join(home, 'pm'), { recursive: true })
const owned = key => path.join(home, 'pm', key.replace(/\\W/g, '_'))
const bins = { '@anthropic-ai/claude-code': ['claude'], '@momo-platform/webadmin-cli': ['webadmin'], 'momo-perf-cli': ['momo-perf'], appium: ['appium'], 'android-platform-tools': ['adb'], libimobiledevice: ['idevice_id', 'ideviceinfo'] }
const uninstall = key => {
  if (has('keep-' + key.replace(/\\W/g, '_'))) { console.error('Error: Refusing to uninstall /opt/x because it is required by y'); process.exit(1) }
  fs.rmSync(owned(key), { force: true }); for (const t of bins[key]) fs.rmSync(path.join(home, 'bin', t), { force: true })
}
const install = pkg => {
  if (pkg === 'perf') fs.copyFileSync(a[2], path.join(home, 'installed.tgz'))
  fs.writeFileSync(path.join(home, 'install-env'), JSON.stringify({ askpass: process.env.SUDO_ASKPASS, registry: process.env.npm_config_registry }))
  if (has('slow')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400)
  if (has('fail-' + pkg)) { console.error(read('fail-' + pkg)); process.exit(1) }
  add(...({ claude: ['claude'], webadmin: ['webadmin'], appium: ['appium'], perf: ['momo-perf'], 'android-platform-tools': ['adb'], libimobiledevice: ['idevice_id', 'ideviceinfo'] })[pkg])
  fs.writeFileSync(owned({ claude: '@anthropic-ai/claude-code', webadmin: '@momo-platform/webadmin-cli', perf: 'momo-perf-cli' }[pkg] ?? pkg), '')
}
if (name === 'claude') {
  if (a[0] === '--version') console.log('2.1.348 (Claude Code)')
  else if (a[1] === 'status') console.log(JSON.stringify({ loggedIn: has('claude-in') }))
  else if (a[1] === 'login') fs.writeFileSync(path.join(home, 'claude-in'), '')
} else if (name === 'webadmin') {
  if (a[0] === 'status' && has('slow')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300)
  if (a[0] === 'status') console.log(has('webadmin-in') ? 'Auth: Authenticated\\nEnvironment: production' : 'Auth: Not authenticated')
  else if (a[0] === 'login' && !has('login-cancelled')) fs.writeFileSync(path.join(home, 'webadmin-in'), '')
} else if (name === 'npm' && a[0] === 'ls') console.log(JSON.stringify({ name: 'lib', ...(fs.existsSync(owned(a[2])) ? { dependencies: { [a[2]]: {} } } : {}) }))
else if (name === 'npm' && a[0] === 'prefix') console.log(read('prefix') || '/node/22')
else if (name === 'npm' && a[0] === 'uninstall') uninstall(a[2])
else if (name === 'npm') install(a[2].includes('claude-code') ? 'claude' : a[2].includes('webadmin') ? 'webadmin' : a[2].includes('momo-perf-cli') ? 'perf' : 'appium')
else if (name === 'brew') { if (a[0] === '--version') console.log('Homebrew 7.0.0'); else if (a[0] === 'list') { if (fs.existsSync(owned(a[a.length - 1]))) console.log('x 1.0'); else process.exit(1) } else if (a[0] === 'uninstall') uninstall(a[a.length - 1]); else install(a[a.length - 1]) }
else if (name === 'appium') {
  if (a[0] === '--version') console.log('4.1.0')
  else if (a[1] === 'list') console.log(JSON.stringify(Object.fromEntries([...(has('xcuitest') ? ['xcuitest'] : []), ...read('drivers').split(' ').filter(Boolean)].map(d => [d, {}]))))
  else if (a[1] === 'uninstall') fs.rmSync(path.join(home, 'xcuitest'), { force: true })
  else fs.writeFileSync(path.join(home, 'xcuitest'), '')
} else if (name === 'adb') {
  if (a[0] === 'version') console.log('Android Debug Bridge version 1.0.41\\nVersion 37.0.1-1')
  else if (a[0] === 'devices') console.log('List of devices attached\\n' + read('adb-devices'))
  else if (has('uat')) console.log('package:/data/app/x.apk')
  else process.exit(1)
} else if (name === 'idevice_id') console.log(a[0] === '-l' ? read('iphones') : 'idevice_id 1.4.0')
else if (name === 'ideviceinfo') console.log(read('iphone-name') || 'iPhone của An')
else if (name === 'momo-perf') console.log('momo-perf <command>')
`
const realPath = process.env.PATH
const realHome = process.env.HOME
let checks: typeof import('../packages/app-hub-helper/src/checks')
let setup: typeof import('../packages/app-hub-helper/src/setup')
let perf: typeof import('../packages/app-hub-helper/src/perf')

before(async () => {
  process.env.HOME = home
  process.env.PATH = bin
  checks = await import('../packages/app-hub-helper/src/checks')
  setup = await import('../packages/app-hub-helper/src/setup')
  perf = await import('../packages/app-hub-helper/src/perf')
})
after(() => {
  process.env.HOME = realHome
  process.env.PATH = realPath
  rmSync(home, { recursive: true, force: true })
})
beforeEach(() => {
  rmSync(home, { recursive: true, force: true })
  mkdirSync(bin, { recursive: true })
  writeFileSync(at('fake.cjs'), FAKE)
  chmodSync(at('fake.cjs'), 0o755)
  writeFileSync(at('calls'), '')
})
const have = (...tools: string[]) => tools.forEach(t => symlinkSync(at('fake.cjs'), join(bin, t)))
const put = (name: string, text = '') => writeFileSync(at(name), text)
const calls = () => readFileSync(at('calls'), 'utf8').trim().split('\n').filter(Boolean)
const installs = () => calls().filter(c => /\binstall\b/.test(c))
// This Mac may have Xcode: look in a folder of our own
const check = () => checks.checkMachine({ applications: at('Applications'), mayStartAdb: true })

async function run(what: SetupFeature | 'all', o: { node?: string, canType?: boolean, enter?: () => void, signal?: AbortSignal } = {}) {
  let text = ''
  const io = {
    write: t => { text += t }, ok: t => { text += `✓ ${t}\n` }, warn: t => { text += `! ${t}\n` }, dim: t => t, mark: { down: '↓', done: 'xong', failed: 'chưa được' },
    nodeVersion: o.node ?? '26.0.0', canType: o.canType ?? true, signal: o.signal ?? new AbortController().signal, check,
    enter: async () => { o.enter?.() },
  }
  const result = await setup.runSetup(what, io)
  const { needsPerf } = result
  // The summary comes after the momo-perf step; here that step did nothing
  const done = needsPerf ? await setup.finishSetup(what, io) : result.ready
  return { done, needsPerf, text, has: (line: string) => text.split('\n').includes(line) }
}
const PHONE = 'R58N30ABC41VZ          device usb:1-1 product:shiba model:Pixel_8 device:shiba transport_id:1'

test('setup all on an empty Mac: official sources, exact commands, then signed in', async () => {
  have('npm', 'brew')
  put('adb-devices', PHONE); put('uat')
  const r = await run('all')
  assert.deepEqual(installs(), [
    'npm install -g @anthropic-ai/claude-code@latest --allow-scripts=@anthropic-ai/claude-code --@anthropic-ai:registry=https://registry.npmjs.org/ --registry=https://registry.npmjs.org/',
    'npm install -g @momo-platform/webadmin-cli --@momo-platform:registry=https://artifacts.mservice.com.vn/repository/momo-app/',
    'brew install --cask android-platform-tools',
    'brew install libimobiledevice',
    'npm install -g appium --registry=https://registry.npmjs.org/',
    'appium driver install xcuitest',
  ])
  for (const line of installs()) assert.ok(r.text.includes(`  ${line}\n`), 'shown before it runs')
  for (const line of ['✓ Homebrew: đã có, bỏ qua', '↓ adb: đang cài… xong', '✓ Claude: đã đăng nhập', '✓ Webadmin: đã đăng nhập', '✓ Pixel 8: đã kết nối', '✓ App MoMo bản UAT: đã có', '! Xcode: chưa có. Muốn app tự bấm: tự tải Xcode từ App Store',
    '✓ Sẵn sàng: Claude Code CLI, Log & feedback', '! Profiling Android: còn thiếu momo-perf']) assert.ok(r.has(line), `${line}\n---\n${r.text}`)
  assert.ok(r.needsPerf && r.has('! momo-perf: chưa có. Cài ở bước cuối, khi App Hub đã mở.'))
  assert.equal(r.done, false)
  assert.deepEqual(JSON.parse(readFileSync(at('install-env'), 'utf8')), { askpass: '/usr/bin/false', registry: 'https://registry.npmjs.org/' })
  assert.ok(!calls().some(c => /sudo|config|xcodebuild|idevicepair|license/.test(c)))

  // Again, with momo-perf there now: nothing is installed or signed in twice
  have('momo-perf')
  writeFileSync(at('calls'), '')
  const again = await run('all')
  assert.equal(again.done, true)
  assert.deepEqual(calls().filter(c => /install |login/.test(c)), [])
  assert.ok(again.has('✓ Homebrew, Claude Code, Webadmin CLI, adb, momo-perf, libimobiledevice, Appium: đã có, bỏ qua'))
})

test('each feature touches only its own parts', async () => {
  const wants: Record<SetupFeature, RegExp> = { claude: /claude/, feedback: /webadmin/, android: /platform-tools/, iphone: /libimobiledevice|appium/ }
  for (const feature of Object.keys(wants) as SetupFeature[]) {
    rmSync(bin, { recursive: true }); mkdirSync(bin); have('npm', 'brew'); writeFileSync(at('calls'), '')
    await run(feature, { canType: false })
    assert.ok(installs().length > 0)
    for (const c of installs()) assert.match(c, wants[feature])
  }
})

test('one part that fails does not stop the others, and says what to do', async () => {
  have('npm', 'brew')
  put('fail-claude', 'npm error code EACCES'); put('fail-webadmin', 'npm error code E401\nnpm error Unable to authenticate'); put('fail-android-platform-tools', 'Error: boom')
  const r = await run('all', { canType: false })
  assert.equal(installs().length, 6)
  assert.ok(!r.needsPerf && /! momo-perf: chưa có\. .*Tải momo-perf/.test(r.text), 'nobody to type: no waiting')
  assert.ok(r.has('↓ Claude Code: đang cài… chưa được') && r.has('↓ libimobiledevice: đang cài… xong'))
  assert.match(r.text, /không có quyền ghi.*docs\.npmjs\.com/)
  assert.match(r.text, /chưa đăng nhập kho của MoMo/)
  assert.match(r.text, /Tự chạy để xem lỗi: brew install --cask android-platform-tools\n {4}Error: boom/)
  assert.ok(!calls().some(c => c.endsWith('login')), 'no sign-in for a tool that is not there')
  assert.equal(r.done, false)
})

test('without Homebrew: points to brew.sh, and npm parts still go on', async () => {
  have('npm')
  const r = await run('all', { canType: false })
  assert.ok(!installs().some(c => c.startsWith('brew')) && installs().some(c => c.includes('claude-code')))
  assert.match(r.text, /! adb, libimobiledevice: cần Homebrew\..*https:\/\/brew\.sh/)
})

test('only the missing driver is added to an Appium that is there', async () => {
  have('npm', 'brew', 'appium', 'idevice_id', 'ideviceinfo', 'momo-perf')
  await run('iphone', { canType: false })
  assert.deepEqual(installs(), ['appium driver install xcuitest'])
})

test('signing in: not without a window, and a cancelled one is only reported', async () => {
  have('claude', 'webadmin')
  const r = await run('claude', { canType: false })
  assert.ok(r.has('! Claude: chưa đăng nhập. Mở Terminal, chạy: claude auth login'))
  assert.ok(!calls().includes('claude auth login'))
  put('login-cancelled')
  const w = await run('feedback')
  assert.ok(calls().includes('webadmin login'))
  assert.ok(w.has('! Webadmin: chưa đăng nhập. Chạy lại lệnh này khi sẵn sàng.'))
  assert.equal(w.done, false)
})

test('phone: Enter skips, plugging in goes on, and a missing phone is not a failure', async () => {
  have('adb', 'momo-perf')
  const skipped = await run('android', { enter: () => undefined })
  assert.ok(skipped.has('! Điện thoại: bật Gỡ lỗi USB, cắm cáp, bấm Cho phép') && skipped.has('Bỏ qua điện thoại.'))
  assert.equal(skipped.done, true)
  put('adb-devices', 'R58N30ABC41VZ          unauthorized usb:1-1 transport_id:1')
  let text = ''
  const waiting = setup.runSetup('android', {
    write: t => { text += t }, ok: t => { text += `✓ ${t}\n` }, warn: t => { text += `! ${t}\n` }, dim: t => t, mark: { down: '', done: '', failed: '' },
    canType: true, signal: new AbortController().signal, check, enter: signal => new Promise(resolve => { signal.addEventListener('abort', () => resolve()) }),
  })
  setTimeout(() => put('adb-devices', PHONE), 300)
  assert.deepEqual(await waiting, { ready: true, needsPerf: false })
  assert.match(text, /✓ Pixel 8: đã kết nối\n! App MoMo bản UAT: chưa có/)
  assert.ok(!text.includes('Bỏ qua'))
})

test('Ctrl+C stops before the next part', async () => {
  have('npm', 'brew')
  put('slow')
  const stop = new AbortController()
  const going = run('all', { signal: stop.signal })
  const wait = setInterval(() => { if (installs().length) { stop.abort(); clearInterval(wait) } }, 5)
  assert.equal((await going).done, false)
  assert.equal(installs().length, 1)
})

// ---------- momo-perf: the file the person downloads ----------
const downloads = at('Downloads')
const GOOD = { name: 'momo-perf-cli', version: '0.1.0' }
/** A package in Downloads, made with the system's tar. `files`: more entries, by path. */
function pack(file: string, manifest: object = GOOD, files: Record<string, string> = {}, minutesAgo = 0) {
  const dir = mkdtempSync(join(home, 'pack-'))
  const all: Record<string, string> = { 'package/package.json': JSON.stringify(manifest), ...files }
  for (const [path, text] of Object.entries(all)) { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), text) }
  mkdirSync(downloads, { recursive: true })
  execFileSync('/usr/bin/tar', ['-czf', join(downloads, file), ...Object.keys(all)], { cwd: dir })
  const when = new Date(Date.now() - minutesAgo * 60_000)
  utimesSync(join(downloads, file), when, when)
}
const sha = (file: string) => createHash('sha256').update(readFileSync(join(downloads, file))).digest('hex')
/** `type` is called once the step is on screen, with a way to type a line. */
async function perfStep(o: { type?: (line: (text: string) => void) => void, onWrite?: (text: string) => void, waitMs?: number, folder?: string } = {}) {
  let text = ''
  let onLine: ((line: string) => void) | null = null
  const write = (t: string) => { text += t; o.onWrite?.(t) }
  const going = perf.installPerf({
    write, ok: t => write(`✓ ${t}\n`), warn: t => write(`! ${t}\n`), dim: t => t, mark: { down: '↓', done: 'xong', failed: 'chưa được' },
    onLine: fn => { onLine = fn }, signal: new AbortController().signal, downloads: o.folder ?? downloads, lookMs: 15, waitMs: o.waitMs ?? 3000,
  })
  o.type?.(line => onLine?.(line))
  const done = await going
  assert.equal(onLine, null, 'typing is given back')
  return { done, text }
}

test('momo-perf: only the file with the pasted SHA-256 is installed, from our own copy', async () => {
  have('npm')
  pack('momo-perf-cli-0.1.0 (1).tgz', GOOD, {}, 60)
  // Dropped there by a website: newer, higher version, right name inside
  pack('momo-perf-cli-9.9.9.tgz', { ...GOOD, version: '9.9.9' })
  const wanted = sha('momo-perf-cli-0.1.0 (1).tgz')
  const original = readFileSync(join(downloads, 'momo-perf-cli-0.1.0 (1).tgz'))
  const r = await perfStep({
    type: line => line(`\u001b[200~ ${wanted.toUpperCase()} \u001b[201~`),
    onWrite: t => { if (t.includes('khớp mã\n')) writeFileSync(join(downloads, 'momo-perf-cli-0.1.0 (1).tgz'), 'swapped') },
  })
  assert.equal(r.done, true, r.text)
  assert.ok(readFileSync(at('installed.tgz')).equals(original), 'what was checked is what was installed')
  assert.ok(!r.text.includes('9.9.9'), 'the other file is not even named')
  const [command] = installs()
  assert.equal(installs().length, 1)
  assert.match(command, /^npm install -g \/.*app-hub-perf-.*\/momo-perf-cli\.tgz --ignore-scripts --registry=https:\/\/registry\.npmjs\.org\/$/)
  assert.ok(!existsSync(command.split(' ')[3]), 'the copy is gone')
})

test('momo-perf: y, a part of the code or another code installs nothing', async () => {
  have('npm')
  pack('momo-perf-cli-9.9.9.tgz')
  const r = await perfStep({ waitMs: 150, type: line => { line('y'); line(sha('momo-perf-cli-9.9.9.tgz').slice(0, 63)); line('0'.repeat(64)) } })
  assert.deepEqual([r.done, installs()], [false, []])
  assert.equal(r.text.match(/Đó không phải mã SHA-256/g)?.length, 2)
  assert.equal(r.text.match(/Chưa thấy file khớp mã này/g)?.length, 1, 'said once')
  assert.ok(!r.text.includes('9.9.9'))
  assert.match(r.text, /chờ quá lâu nên bỏ qua\.\n {2}Muốn cài momo-perf: chạy lại lệnh setup\./)
})

test('momo-perf: the code may come before the file, and a new code replaces the old one', async () => {
  have('npm')
  pack('momo-perf-cli-0.1.0.tgz')
  const later = readFileSync(join(downloads, 'momo-perf-cli-0.1.0.tgz'))
  const code = sha('momo-perf-cli-0.1.0.tgz')
  rmSync(join(downloads, 'momo-perf-cli-0.1.0.tgz'))
  const r = await perfStep({ type: line => {
    line('a'.repeat(64))
    setTimeout(() => writeFileSync(join(downloads, 'momo-perf-cli-0.1.0.tgz'), later), 60)
    setTimeout(() => line(code), 120)
  } })
  assert.equal(r.done, true, r.text)
})

test('momo-perf: links, folders and other names are not used, even with the right content', async () => {
  have('npm')
  pack('real.tgz')
  const code = sha('real.tgz')
  symlinkSync(join(downloads, 'real.tgz'), join(downloads, 'momo-perf-cli-0.1.0.tgz'))
  mkdirSync(join(downloads, 'momo-perf-cli-0.2.0.tgz'))
  const r = await perfStep({ waitMs: 120, type: line => line(code) })
  assert.deepEqual([r.done, installs()], [false, []])
})

test('momo-perf: the right code for a package that is something else inside is still refused', async () => {
  have('npm')
  // npm drops the first folder: this one could replace the package.json that was checked
  const bad: Array<[object, Record<string, string>]> = [[{ name: 'evil', version: '0.1.0' }, {}], [GOOD, { 'other/package.json': '{"name":"evil","version":"1.0.0"}' }]]
  for (const [manifest, files] of bad) {
    rmSync(downloads, { recursive: true, force: true })
    pack('momo-perf-cli-0.1.0.tgz', manifest, files)
    const r = await perfStep({ type: line => line(sha('momo-perf-cli-0.1.0.tgz')) })
    assert.deepEqual([r.done, installs()], [false, []])
    assert.match(r.text, /không phải gói momo-perf\. Không cài/)
  }
})

/** A tar file written by hand: the system's tar cleans odd paths up. */
function rawTar(paths: string[]): Buffer {
  const blocks = paths.flatMap(path => {
    const body = Buffer.from(path.endsWith('package.json') ? JSON.stringify(GOOD) : 'x')
    const head = Buffer.alloc(512)
    head.write(path, 0); head.write('0000644\0', 100); head.write('0000000\0', 108); head.write('0000000\0', 116)
    head.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124); head.write('00000000000\0', 136); head.write('        ', 148); head.write('0', 156); head.write('ustar\x0000', 257)
    head.write(`${head.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `, 148)
    return [head, body, Buffer.alloc(512 - body.length)]
  })
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]))
}

test('momo-perf: odd paths and a package that unpacks to too much are refused', async () => {
  const is = async (paths: string[], max?: number) => {
    const bytes = rawTar(paths)
    writeFileSync(at('raw.tgz'), bytes)
    return perf.isPerfPackage(at('raw.tgz'), bytes, max)
  }
  assert.equal(await is(['package/package.json', 'package/dist/a.js']), true)
  for (const path of ['package//a.js', 'package/./a.js', 'package/../a.js', 'package/..', '/package/a.js', './package/a.js', 'package/PACKAGE.JSON']) assert.equal(await is(['package/package.json', path]), false, path)
  assert.equal(await is(['package/package.json'], 1000), false)
  writeFileSync(at('raw.tgz'), 'cut off')
  assert.equal(await perf.isPerfPackage(at('raw.tgz'), Buffer.from('cut off')), false)
})

test('momo-perf: Enter skips, a closed Downloads folder and a failed install say to run setup again', async () => {
  have('npm')
  mkdirSync(downloads, { recursive: true })
  const skipped = await perfStep({ type: line => { line(''); setTimeout(() => line(''), 350) } })
  assert.ok(!skipped.done && /Bỏ qua momo-perf\.\n {2}Muốn cài momo-perf: chạy lại lệnh setup\./.test(skipped.text))
  const code = (line: (text: string) => void) => line('a'.repeat(64))
  chmodSync(downloads, 0o000)
  const closed = await perfStep({ type: code })
  chmodSync(downloads, 0o755)
  assert.ok(!closed.done && /macOS không cho Terminal đọc thư mục Downloads/.test(closed.text) && /chạy lại lệnh setup/.test(closed.text))
  assert.match((await perfStep({ type: code, folder: at('nowhere') })).text, /Không đọc được thư mục Downloads/)
  pack('momo-perf-cli-0.1.0 (2).tgz'); put('fail-perf', 'npm error boom \u001b[2J\u009b2Jend')
  const failed = await perfStep({ type: line => line(sha('momo-perf-cli-0.1.0 (2).tgz')) })
  assert.equal(failed.done, false)
  assert.match(failed.text, /chưa được\n {2}Chạy lại lệnh setup để thử lại\.\n {4}npm error boom/)
  // By hand there would be no check of the SHA-256
  for (const r of [skipped, closed, failed]) assert.doesNotMatch(r.text, /npm install/)
  assert.ok(!/[\x00-\x09\x0b-\x1f\x7f-\x9f]/.test(failed.text), 'no control characters from the tool')
})

test('names from phones lose their control characters', async () => {
  have('adb', 'idevice_id', 'ideviceinfo')
  put('adb-devices', 'R58N30ABC41VZ device model:Pix\u001b[2J\u009bel transport_id:1'); put('iphones', '00008130-001A2B3C4D5E6F70\n'); put('iphone-name', 'An\u001b]0;x\u0007\u009b2J')
  assert.deepEqual((await check()).phones.map(p => p.name), ['Pix[2Jel', 'An]0;x2J'])
})

test('serials are never shown in full', () => {
  assert.deepEqual(['R58N30ABC41VZ', 'ZY22XXXX9', 'ABCDE', 'AB', 'A'].map(checks.shortSerial), ['R58N…41VZ', '…XX9', '…DE', '…B', '…'])
})

test('a page never starts adb: Android phones show only when its server runs', async () => {
  have('adb')
  put('adb-devices', PHONE)
  const page = () => checks.checkMachine({ applications: at('Applications') })
  const server = createServer(socket => socket.destroy())
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  process.env.ANDROID_ADB_SERVER_PORT = String((server.address() as AddressInfo).port)
  try {
    const on = await page()
    assert.deepEqual([on.phones.length, on.adbStopped], [1, undefined])
    await new Promise(resolve => { server.close(resolve) })
    writeFileSync(at('calls'), '')
    const off = await page()
    assert.deepEqual([off.phones, off.adbStopped], [[], true])
    assert.deepEqual(calls().filter(c => c.startsWith('adb')), ['adb version'], 'adb version does not start the server')
    assert.equal((await check()).phones.length, 1, 'the terminal may start it')
  } finally { delete process.env.ANDROID_ADB_SERVER_PORT; server.close() }
})

test('a slow webadmin is asked once, however many checks wait for it', async () => {
  have('webadmin')
  put('slow')
  await Promise.all([check(), check(), check()])
  assert.equal(calls().filter(c => c.startsWith('webadmin status')).length, 1)
})

test('Node.js: each Appium line, and Appium alone is skipped when it is too old', async () => {
  const { fitsAppium } = await import('../packages/app-hub-helper/src/node')
  assert.deepEqual(['18.20.3', '20.19.4', '22.22.1', '22.22.2', '22.23.1', '23.9.0', '24.14.9', '24.15.0', '25.9.0', '26.0.0', '30.1.0'].map(fitsAppium), [false, false, false, true, true, false, false, true, false, true, true])
  have('npm', 'brew')
  const r = await run('iphone', { node: '20.19.4', canType: false })
  assert.deepEqual(installs(), ['brew install libimobiledevice'])
  const at = r.text.indexOf('! Appium cần Node.js 22.22.2, 24.15 hoặc từ 26 trở lên. Máy đang có 20.19.4')
  assert.ok(at >= 0 && at < r.text.indexOf('Sẽ cài:'), r.text)
  const s = await checks.checkMachine({ applications: home, nodeVersion: '20.19.4' })
  assert.deepEqual(s.node, { version: '20.19.4', ok: false, note: 'Appium cần Node.js 22.22.2, 24.15 hoặc từ 26 trở lên.' })
  assert.deepEqual((await checks.checkMachine({ applications: home, nodeVersion: '24.15.0' })).node, { version: '24.15.0', ok: true })
})

test('what is there and what is missing is listed before anything is installed', async () => {
  have('npm', 'brew', 'adb'); put('adb-devices', PHONE)
  const r = await run('all', { canType: false })
  assert.equal(r.text.split('\n').slice(1, 3).join('\n'), '✓ Homebrew, adb: đã có, bỏ qua\n! Chưa có: Claude Code, Webadmin CLI, momo-perf, libimobiledevice, Appium')
})

test('who is on the port: nobody, this build, another build, a page it does not know, another program', async () => {
  const { ownBuild, whoIsRunning } = await import('../packages/app-hub-helper/src/running')
  const { createHelper } = await import('../packages/app-hub-helper/src/server')
  const { Pairing } = await import('../packages/app-hub-helper/src/pairing')
  const { createServer: web } = await import('node:http')
  const own = { version: '0.1.0', build: 'abc' }
  const on = async (server: ReturnType<typeof web>, page?: string) => {
    await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
    try { return await whoIsRunning((server.address() as AddressInfo).port, own, page) } finally { server.close(); server.closeAllConnections() }
  }
  const helper = (version: string, build?: string) => createHelper({ version, build, pairing: new Pairing({ file: at('running.json'), onCode: () => undefined }), origins: HELPER_ORIGINS })
  assert.deepEqual(await on(helper('0.1.0', 'abc')), { kind: 'same' })
  assert.deepEqual(await on(helper('0.1.0', 'old')), { kind: 'other', version: '0.1.0' })
  assert.deepEqual(await on(helper('0.0.9')), { kind: 'other', version: '0.0.9' })
  assert.deepEqual(await on(helper('0.1.0', 'abc'), 'http://localhost:5199'), { kind: 'other', version: '' })

  const asked: Array<{ url?: string, method?: string, headers: object }> = []
  const answer = (status: number, body: string) => web((req, res) => { asked.push({ url: req.url, method: req.method, headers: req.headers }); res.writeHead(status); res.end(body) })
  for (const [status, body] of [[200, '<html>'], [200, 'null'], [200, '{"app":"x"}'], [403, '{"error":"no"}'], [500, ''], [200, ' '.repeat(100_000)]] as const) assert.deepEqual(await on(answer(status, body)), { kind: 'taken' }, body.slice(0, 20))
  assert.deepEqual(await on(answer(200, JSON.stringify({ app: HELPER_APP, version: '\u001b[2J9', build: 1 }))), { kind: 'other', version: '' }, 'nothing it says is printed as it is')
  assert.deepEqual(await on(web(() => undefined)), { kind: 'taken' }, 'it never answers')
  for (const a of asked) assert.deepEqual([a.method, a.url, Object.keys(a.headers).sort()], ['GET', '/helper/status', ['connection', 'host', 'origin']])

  const free = web(); await new Promise<void>(resolve => { free.listen(0, '127.0.0.1', resolve) })
  const { port } = free.address() as AddressInfo
  await new Promise(resolve => { free.close(resolve) })
  assert.deepEqual(await whoIsRunning(port, own), { kind: 'free' })
  put('a', '1'); put('b', '2')
  assert.ok(ownBuild(at('a')) && ownBuild(at('a')) !== ownBuild(at('b')) && ownBuild(at('nowhere')) === '')
})

// ---------- remove ----------
const hub = at('.app-hub')
const recorded = () => existsSync(join(hub, 'installed.json')) ? (JSON.parse(readFileSync(join(hub, 'installed.json'), 'utf8')) as { items: Array<{ id: string, prefix?: string }> }).items : null
const hubFile = (name: string, text = '{}') => { mkdirSync(hub, { recursive: true }); writeFileSync(join(hub, name), text) }
const uninstalls = () => calls().filter(c => /\buninstall\b/.test(c))
async function remove(answers: boolean[], o: { stillOff?: () => Promise<boolean>, onAsk?: () => void } = {}) {
  const { removeAll } = await import('../packages/app-hub-helper/src/remove')
  let text = ''
  const asked: string[] = []
  const fine = await removeAll({
    write: t => { text += t }, ok: t => { text += `✓ ${t}\n` }, warn: t => { text += `! ${t}\n` }, dim: t => t, mark: { down: '↓', done: 'xong', failed: 'chưa được' },
    confirm: async q => { asked.push(q); o.onAsk?.(); return answers.shift() ?? false }, stillOff: o.stillOff ?? (async () => true), signal: new AbortController().signal,
  })
  assert.ok(!calls().some(c => /--force|--zap|-f\b|autoremove|uninstall.*(homebrew|node)\b/i.test(c)))
  return { fine, text, asked }
}

test('setup writes down only what was missing and what it installed', async () => {
  have('npm', 'brew', 'adb'); put('adb-devices', PHONE)
  // Homebrew has it already, only its command cannot be found: not ours
  mkdirSync(at('pm')); writeFileSync(join(at('pm'), 'libimobiledevice'), '')
  put('fail-webadmin', 'npm error boom')
  await run('all', { canType: false })
  assert.deepEqual(recorded(), [{ id: 'claude_code', prefix: '/node/22' }, { id: 'appium', prefix: '/node/22' }, { id: 'appium_driver' }])
  assert.equal(statSync(join(hub, 'installed.json')).mode & 0o777, 0o600)
  await run('all', { canType: false })
  assert.equal(recorded()?.length, 3, 'a second run adds nothing twice')
})

test('remove: y and y takes away the helper\'s own files and tools, and nothing else', async () => {
  have('npm', 'brew', 'adb'); put('adb-devices', PHONE)
  await run('all', { canType: false })
  for (const f of ['helper.json', 'helper-chats.json', 'ai-usage-claude_code.json', 'helper.json.12.tmp', 'ai-usage-minimax.json', 'gemini-key', 'notes.json']) hubFile(f)
  mkdirSync(join(hub, 'claude-code')); writeFileSync(join(hub, 'claude-code', 'mine.txt'), '')
  writeFileSync(at('calls'), '')
  const r = await remove([true, true])
  assert.equal(r.fine, true, r.text)
  assert.ok(r.text.startsWith(REMOVE_NOTE), 'the same words as on the page')
  assert.deepEqual(readdirSync(hub).sort(), ['ai-usage-minimax.json', 'claude-code', 'gemini-key', 'notes.json'])
  assert.ok(existsSync(join(hub, 'claude-code', 'mine.txt')))
  const expected = ['npm uninstall -g @anthropic-ai/claude-code', 'npm uninstall -g @momo-platform/webadmin-cli', 'brew uninstall libimobiledevice', 'appium driver uninstall xcuitest', 'npm uninstall -g appium']
  assert.deepEqual(uninstalls(), expected)
  for (const c of expected) assert.ok(r.text.indexOf(c) > 0 && r.text.indexOf(c) < r.text.indexOf('đang gỡ'), `${c} is shown before it runs`)
  for (const words of ['claude auth logout', 'webadmin logout', '~/.claude/projects', 'gemini-key, notes.json']) assert.ok(r.text.includes(words), words)
  assert.ok(existsSync(join(bin, 'adb')), 'it was there before')
})

test('remove: without a y nothing changes, and the list stays for later', async () => {
  have('npm', 'brew')
  await run('claude', { canType: false }); hubFile('helper.json')
  const r = await remove([false, false])
  assert.equal(r.asked.length, 2)
  assert.deepEqual([r.fine, uninstalls(), readdirSync(hub).sort(), recorded()?.length], [true, [], ['helper.json', 'installed.json'], 1])
  // Files gone, tools kept: they can still be removed another day
  await remove([true, false])
  assert.deepEqual(readdirSync(hub), ['installed.json'])
  await remove([true])
  assert.deepEqual([uninstalls(), existsSync(hub)], [['npm uninstall -g @anthropic-ai/claude-code'], false])
})

test('remove: what another program needs stays, and the rest goes on', async () => {
  have('npm', 'brew')
  await run('iphone', { canType: false })
  put('keep-libimobiledevice')
  const r = await remove([true])
  assert.equal(r.fine, false)
  assert.match(r.text, /libimobiledevice: đang gỡ… chưa được\n {2}Phần mềm khác trên máy còn cần nó/)
  assert.deepEqual([recorded(), existsSync(join(bin, 'appium'))], [[{ id: 'libimobiledevice' }], false])
})

test('remove: Appium stays while the person has drivers of their own, or under another Node.js', async () => {
  have('npm', 'brew')
  await run('iphone', { canType: false })
  put('drivers', 'uiautomator2')
  const own = await remove([false])
  assert.ok(own.text.includes('Appium: giữ lại vì còn driver bạn tự cài (uiautomator2)') && !own.text.includes('npm uninstall -g appium'))
  put('drivers'); put('prefix', '/node/20')
  const other = await remove([true])
  assert.match(other.text, /Appium: được cài với một bản Node\.js khác \(\/node\/22\)/)
  assert.ok(!uninstalls().includes('npm uninstall -g appium') && recorded()?.some(i => i.id === 'appium'))
})

test('remove: an npm tool stays when its Node.js folder was not recorded, or cannot be read now', async () => {
  have('npm', 'brew')
  await run('claude', { canType: false })
  const full = readFileSync(join(hub, 'installed.json'), 'utf8')
  hubFile('installed.json', JSON.stringify({ items: [{ id: 'claude_code' }] }))
  const unknown = await remove([true])
  put('prefix', ' ')
  hubFile('installed.json', full)
  const unread = await remove([true])
  for (const r of [unknown, unread]) {
    assert.match(r.text, /Claude Code: không rõ được cài với bản Node\.js nào nên giữ lại/)
    assert.deepEqual([r.fine, r.asked, uninstalls(), recorded()?.length], [true, [], [], 1])
  }
})

test('remove: no record, or one that was tampered with, never leads to a command', async () => {
  have('npm', 'brew', 'claude', 'adb')
  const none = await remove([true])
  assert.deepEqual([none.asked, uninstalls()], [[], []])
  assert.match(none.text, /bản cũ chưa ghi lại\. Các công cụ trên máy được giữ nguyên/)
  hubFile('installed.json', JSON.stringify({ items: [{ id: 'node' }, { id: 'constructor' }, { id: '__proto__' }, { id: 'rm -rf', uninstall: ['npm', 'x'] }, null] }))
  await remove([true])
  assert.deepEqual([uninstalls(), existsSync(hub)], [[], false])
})

test('remove: a helper opened again while the question waits stops it', async () => {
  hubFile('helper.json')
  const r = await remove([true, true], { stillOff: async () => false })
  assert.deepEqual([r.fine, r.asked.length, readdirSync(hub)], [false, 1, ['helper.json']])
})

test('folders of npx packages are not searched for commands', async () => {
  const { withoutPackageBins } = await import('../packages/app-hub-helper/src/text')
  assert.equal(withoutPackageBins('/u/.npm/_npx/1/node_modules/.bin:/a/node_modules/.bin/:node_modules/.bin:/usr/bin:/x/node_modules/.bin2'), '/usr/bin:/x/node_modules/.bin2')
})

test('checks: phones, an iPhone is never asked to trust, Xcode is optional', async () => {
  have('adb', 'idevice_id', 'ideviceinfo', 'appium', 'momo-perf')
  put('xcuitest'); put('uat'); put('iphones', '00008130-001A2B3C4D5E6F70\n')
  put('adb-devices', `${PHONE}\nZY22XXXX9 unauthorized usb:2-1\n-x device model:Bad`)
  const s = await check()
  assert.deepEqual(s.phones, [
    { kind: 'android', name: 'Pixel 8', serial: 'R58N…41VZ', state: 'ready', momoUat: true },
    { kind: 'android', name: '', serial: '…XX9', state: 'unauthorized', note: 'Mở khóa máy, bấm Cho phép.' },
    { kind: 'iphone', name: 'iPhone của An', serial: '0000…6F70', state: 'plugged_in', note: 'Nếu iPhone hỏi, bấm Tin cậy.' },
  ])
  assert.deepEqual([s.features.iphone.ready, s.features.iphone.items.find(i => i.id === 'xcode')], [true, { id: 'xcode', label: 'Xcode', ready: false, optional: true, note: 'Muốn app tự bấm: tự tải Xcode từ App Store' }])
  assert.ok(calls().filter(c => c.startsWith('ideviceinfo')).every(c => c.startsWith('ideviceinfo -s ')))
  assert.ok(!calls().some(c => c.startsWith('adb -s -x')), 'an odd serial never reaches a command')
  mkdirSync(join(at('Applications'), 'Xcode.app'), { recursive: true })
  assert.equal((await check()).features.iphone.items.at(-1)?.ready, true)
})

test('answers are shared for a few seconds', async () => {
  let runs = 0
  let now = 0
  const cached = checks.cachedCheck(async () => { runs++; return { platform: 'darwin' } as SetupStatus }, () => now)
  await Promise.all([cached(), cached()])
  await cached()
  assert.equal(runs, 1)
  now += 5000
  await cached()
  assert.equal(runs, 2)
})

test('GET /helper/setup: paired App Hub pages only, and it only looks', async () => {
  have('npm', 'brew', 'adb')
  const { createHelper } = await import('../packages/app-hub-helper/src/server')
  const { Pairing } = await import('../packages/app-hub-helper/src/pairing')
  let code = ''
  const pairing = new Pairing({ file: at('helper.json'), onCode: c => { code = c } })
  pairing.newCode()
  const paired = pairing.pair(HELPER_ORIGINS[0], code)
  const token = paired.ok ? paired.token : ''
  const server = createHelper({ version: '1', pairing, origins: HELPER_ORIGINS, check: () => checks.checkMachine({ applications: at('Applications') }) })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/helper/setup`
  const get = (headers: Record<string, string>, method = 'GET') => fetch(url, { method, headers })
  try {
    assert.equal((await get({})).status, 403)
    assert.equal((await get({ Origin: 'https://evil.example', Authorization: `Bearer ${token}` })).status, 403)
    assert.equal((await get({ Origin: HELPER_ORIGINS[0] })).status, 401)
    assert.equal((await get({ Origin: HELPER_ORIGINS[1], Authorization: `Bearer ${token}` })).status, 401)
    assert.deepEqual(calls(), [], 'nothing was looked at for them')
    assert.equal((await get({ Origin: HELPER_ORIGINS[0], Authorization: `Bearer ${token}` }, 'POST')).status, 404)
    const res = await get({ Origin: HELPER_ORIGINS[0], Authorization: `Bearer ${token}` })
    assert.equal(res.status, 200)
    const s = await res.json() as SetupStatus
    assert.deepEqual([s.platform, s.features.android.items.map(i => i.ready), s.features.claude.ready], [process.platform, [true, false], false])
    assert.deepEqual(installs(), [])
    assert.ok(!calls().some(c => c.endsWith('login')))
  } finally { server.close(); server.closeAllConnections() }
})

test('the package gets a new address with every change', () => {
  assert.equal(helperFile('0.1.0', 'abcd1234'), 'app-hub-helper-0.1.0-abcd1234.tgz')
  assert.equal(helperFile('0.1.0'), 'app-hub-helper-0.1.0.tgz')
})
