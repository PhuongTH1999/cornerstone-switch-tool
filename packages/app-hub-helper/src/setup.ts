// `setup all|claude|feedback|android|iphone`: installs what is missing for a feature, on the person's own command only.
// No sudo, no npm config change, nothing taken from anywhere but the official sources below, all over https.
import { spawn } from 'node:child_process'
import { WEBADMIN_INSTALL_ARGS } from '../../../server/aiProxy'
import { keep } from '../../../server/children'
import { claudeBin } from '../../../server/claudeCode'
import { claudeCodeEnv } from '../../../src/lib/ai/claudeCode'
import { SETUP_FEATURES, SETUP_FEATURE_NAME, type SetupFeature, type SetupItem, type SetupItemId, type SetupPhone, type SetupStatus } from '../../../src/lib/helper/protocol'
import { NPMJS, install, type Command } from './install'
import { Installed, isInstalled, type ToolId } from './installed'
import { APPIUM_NODE, fitsAppium } from './node'
import { FEATURE_ITEMS, MOMO_PERF_NOTE, XCODE_NOTE, checkMachine, findPhones, hasHomebrew } from './checks'

const LOGIN_MS = 5 * 60_000
const PHONE_EVERY_MS = 2_000

const CLAUDE_PACKAGE = '@anthropic-ai/claude-code'
/** For this one command only: the person's npm settings stay as they are. */
const fromNpmjs = [`--registry=${NPMJS}`]
const INSTALL: Partial<Record<SetupItemId, Command[]>> = {
  // allow-scripts: npm 12 leaves out the step that puts the program in place unless it is named here
  claude_code: [['npm', 'install', '-g', `${CLAUDE_PACKAGE}@latest`, `--allow-scripts=${CLAUDE_PACKAGE}`, `--@anthropic-ai:registry=${NPMJS}`, ...fromNpmjs]],
  webadmin_cli: [['npm', ...WEBADMIN_INSTALL_ARGS]],
  adb: [['brew', 'install', '--cask', 'android-platform-tools']],
  libimobiledevice: [['brew', 'install', 'libimobiledevice']],
  appium: [['npm', 'install', '-g', 'appium', ...fromNpmjs], ['appium', 'driver', 'install', 'xcuitest']],
}
const APPIUM_DRIVER_ONLY = INSTALL.appium!.slice(1)
/** What a command puts on the machine, by the name `remove` knows it. */
const puts = (item: SetupItemId, command: Command): ToolId => (command[0] === 'appium' ? 'appium_driver' : item as ToolId)

/** The sign-in runs in the person's own window: what they type or see there does not pass through here. */
function signIn(bin: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise(resolve => {
    const child = keep(spawn(bin, args, { stdio: 'inherit', timeout: LOGIN_MS, env }))
    child.once('error', () => resolve())
    child.once('close', () => resolve())
  })
}

export interface SetupIo {
  /** Without a newline, so "xong" can follow on the same line. */
  write: (text: string) => void
  ok: (text: string) => void
  warn: (text: string) => void
  mark: { down: string, done: string, failed: string }
  dim: (text: string) => string
  /** Can the person type here? If not: no sign-ins and no waiting for a phone. */
  canType: boolean
  /** Resolves when Enter is pressed; stops listening when the signal fires. */
  enter: (signal: AbortSignal) => Promise<void>
  signal: AbortSignal
  check?: () => Promise<SetupStatus>
  nodeVersion?: string
  installed?: Installed
}

const itemsOf = (s: SetupStatus, features: SetupFeature[]): Map<SetupItemId, SetupItem> => new Map(features.flatMap(f => s.features[f].items.map(i => [i.id, i] as const)))
const sentence = (text: string): string => (/[.!?]$/.test(text) || text.includes('http') ? text : `${text}.`)

/** ready: every chosen feature is ready. needsPerf: only momo-perf is still to come, so the summary waits for it. */
export interface SetupResult { ready: boolean, needsPerf: boolean }
const STOPPED: SetupResult = { ready: false, needsPerf: false }
const checkHere = () => checkMachine({ mayStartAdb: true })
const chosen = (what: SetupFeature | 'all'): SetupFeature[] => (what === 'all' ? [...SETUP_FEATURES] : [what])

/** Everything except momo-perf, which needs App Hub open (see perf.ts). A part that fails never stops the next one. */
export async function runSetup(what: SetupFeature | 'all', io: SetupIo): Promise<SetupResult> {
  const check = io.check ?? checkHere
  const features = chosen(what)
  const say = (text: string) => io.write(`${text}\n`)
  const nodeVersion = io.nodeVersion ?? process.versions.node
  say(io.dim(`Đang kiểm tra máy cho: ${features.map(f => SETUP_FEATURE_NAME[f]).join(', ')}…`))
  const [first, brew] = await Promise.all([check(), hasHomebrew()])
  if (io.signal.aborted) return STOPPED
  const items = itemsOf(first, features)
  const tools = [...items.values()].filter(i => !i.id.endsWith('_login'))

  const usesBrew = (id: SetupItemId) => INSTALL[id]?.[0][0] === 'brew'
  const have = [...(brew && tools.some(i => usesBrew(i.id)) ? ['Homebrew'] : []), ...tools.filter(i => i.ready).map(i => i.label)]
  if (have.length) io.ok(`${have.join(', ')}: đã có, bỏ qua`)
  const absent = tools.filter(i => !i.ready && !i.unknown && i.id !== 'xcode')
  if (absent.length) io.warn(`Chưa có: ${absent.map(i => i.label).join(', ')}`)
  for (const i of tools) if (i.unknown) io.warn(`${i.label}: chưa kiểm tra được nên không cài. Chạy lại lệnh này sau.`)

  // ---------- install ----------
  const missing = tools.filter(i => !i.ready && !i.unknown && INSTALL[i.id])
  const commandsOf = (i: SetupItem): Command[] => (i.id === 'appium' && i.version ? APPIUM_DRIVER_ONLY : INSTALL[i.id]!)
  const noBrew = brew ? [] : missing.filter(i => usesBrew(i.id))
  // Installing it would go through and leave an Appium that does not start
  const oldNode = fitsAppium(nodeVersion) ? [] : missing.filter(i => i.id === 'appium')
  const todo = missing.filter(i => !noBrew.includes(i) && !oldNode.includes(i))
  if (oldNode.length) io.warn(`${APPIUM_NODE}. Máy đang có ${nodeVersion} nên bỏ qua Appium, các phần khác vẫn cài. Cập nhật ở https://nodejs.org rồi chạy lại lệnh này.`)
  if (todo.length) {
    say('Sẽ cài:')
    for (const i of todo) for (const c of commandsOf(i)) say(io.dim(`  ${c.join(' ')}`))
  }
  if (noBrew.length) io.warn(`${noBrew.map(i => i.label).join(', ')}: cần Homebrew. Máy chưa có, hoặc Terminal chưa nhận ra. Cài theo hướng dẫn ở https://brew.sh rồi chạy lại lệnh này.`)
  const problems = new Map<SetupItemId, string>()
  const installed = io.installed ?? new Installed()
  for (const i of todo) {
    io.write(`${io.mark.down} ${i.label}: đang cài… `)
    let problem = ''
    for (const command of commandsOf(i)) {
      const id = puts(i.id, command)
      // Not working is not the same as not there: only what was really missing counts as ours
      const had = await isInstalled(id)
      if (io.signal.aborted) return STOPPED
      const r = await install(command)
      if (r.ok && had === false) await installed.add(id)
      if (io.signal.aborted) return STOPPED
      if (!r.ok) { problem = r.why(); break }
    }
    if (problem) problems.set(i.id, problem)
    say(problem ? io.mark.failed : io.mark.done)
    if (problem) say(`  ${problem}`)
  }

  // ---------- sign in ----------
  let now = todo.length ? itemsOf(await check(), features) : items
  for (const i of todo) {
    const after = now.get(i.id)
    if (after && !after.ready && !problems.has(i.id)) io.warn(`${i.label}: đã cài nhưng chưa dùng được. ${sentence(after.note ?? 'Mở cửa sổ Terminal mới rồi chạy lại lệnh này')}`)
  }
  const logins = ([
    ['claude_code', 'claude_login', 'Claude', () => signIn(claudeBin(), ['auth', 'login'], claudeCodeEnv(process.env) as NodeJS.ProcessEnv), 'claude auth login'],
    ['webadmin_cli', 'webadmin_login', 'Webadmin', () => signIn('webadmin', ['login'], process.env), 'webadmin login'],
  ] as const).filter(([tool, login]) => now.get(tool)?.ready && now.get(login)?.ready === false && !now.get(login)?.unknown)
  for (const [, , name, start, command] of logins) {
    if (io.signal.aborted) return STOPPED
    if (!io.canType) { io.warn(`${name}: chưa đăng nhập. Mở Terminal, chạy: ${command}`); continue }
    io.warn(`Đăng nhập ${name} trong trình duyệt sắp mở`)
    await start()
  }
  if (logins.length && io.canType && !io.signal.aborted) now = itemsOf(await check(), features)
  if (io.signal.aborted) return STOPPED
  for (const [tool, login, name] of [['claude_code', 'claude_login', 'Claude'], ['webadmin_cli', 'webadmin_login', 'Webadmin']] as const) {
    if (!now.get(tool)?.ready) continue
    if (now.get(login)?.ready) io.ok(`${name}: đã đăng nhập`)
    else if (io.canType) io.warn(`${name}: chưa đăng nhập. Chạy lại lệnh này khi sẵn sàng.`)
  }

  const perf = now.get('momo_perf')
  const needsPerf = perf?.ready === false && !perf.unknown && io.canType
  if (perf?.ready === false && !perf.unknown) io.warn(`momo-perf: chưa có. ${needsPerf ? 'Cài ở bước cuối, khi App Hub đã mở.' : sentence(MOMO_PERF_NOTE)}`)

  // ---------- phone ----------
  const kinds = ([['android', 'adb'], ['iphone', 'libimobiledevice']] as const).filter(([f, tool]) => features.includes(f) && now.get(tool)?.ready).map(([f]) => f)
  if (kinds.length) await phoneStep(kinds, io)
  if (io.signal.aborted) return STOPPED

  if (now.get('xcode')?.ready === false) io.warn(`Xcode: chưa có. ${XCODE_NOTE}`)

  return { ready: needsPerf ? false : summary(features, now, io), needsPerf }
}

/** The summary once the momo-perf step is over too. */
export async function finishSetup(what: SetupFeature | 'all', io: SetupIo): Promise<boolean> {
  const features = chosen(what)
  return summary(features, itemsOf(await (io.check ?? checkHere)(), features), io)
}

function summary(features: SetupFeature[], now: Map<SetupItemId, SetupItem>, io: SetupIo): boolean {
  io.write('\n')
  const left = features.map(f => ({ name: SETUP_FEATURE_NAME[f], missing: FEATURE_ITEMS[f].map(id => now.get(id)!).filter(i => !i.ready && !i.optional) }))
  const ready = left.filter(f => !f.missing.length)
  if (ready.length) io.ok(`Sẵn sàng: ${ready.map(f => f.name).join(', ')}`)
  for (const f of left) if (f.missing.length) io.warn(`${f.name}: còn thiếu ${f.missing.map(i => i.label).join(', ')}`)
  return ready.length === left.length
}

const connected = (p: SetupPhone): boolean => p.state === 'ready' || p.state === 'plugged_in'

async function phoneStep(kinds: Array<'android' | 'iphone'>, io: SetupIo): Promise<void> {
  const look = async () => (await findPhones()).filter(p => kinds.includes(p.kind))
  let phones = await look()
  if (!phones.some(connected)) {
    if (kinds.includes('android')) io.warn('Điện thoại: bật Gỡ lỗi USB, cắm cáp, bấm Cho phép')
    if (kinds.includes('iphone')) io.warn('iPhone: cắm cáp, mở khóa máy, bấm Tin cậy')
    if (!io.canType) return
    io.warn('Không có điện thoại? Nhấn Enter để bỏ qua')
    const done = new AbortController()
    const end = () => done.abort()
    io.signal.addEventListener('abort', end, { once: true })
    let skipped = false
    void io.enter(done.signal).then(() => { if (!done.signal.aborted) { skipped = true; end() } })
    while (!done.signal.aborted) {
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, PHONE_EVERY_MS)
        done.signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
      })
      if (done.signal.aborted) break
      phones = await look()
      if (phones.some(connected)) end()
    }
    io.signal.removeEventListener('abort', end)
    if (io.signal.aborted) return
    if (skipped) io.write(`${io.dim('Bỏ qua điện thoại.')}\n`)
  }
  for (const p of phones) {
    const name = p.name || `Máy ${p.serial}`
    if (p.state === 'ready') io.ok(`${name}: đã kết nối`)
    else if (p.state === 'plugged_in') io.ok(`${name}: đã cắm. ${p.note ?? ''}`.trim())
    else io.warn(`${name}: ${p.state === 'unauthorized' ? 'chưa cho phép' : 'không trả lời'}. ${p.note ?? ''}`.trim())
    if (p.momoUat) io.ok('App MoMo bản UAT: đã có')
    else if (connected(p)) io.warn(p.momoUat === false ? 'App MoMo bản UAT: chưa có, tự cài trên điện thoại' : 'App MoMo bản UAT: tự cài trên điện thoại nếu chưa có')
  }
}
