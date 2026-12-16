// What is on this machine for each App Hub feature. Only looks: nothing here installs, signs in or asks a phone anything.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { keep } from '../../../server/children'
import { claudeCodeStatus } from '../../../server/claudeCode'
import { webadminStatus } from '../../../server/webadminProxy'
import { CLAUDE_LOGIN_COMMAND } from '../../../src/lib/ai/claudeCode'
import { APPIUM_NODE, fitsAppium } from './node'
import { clean } from './text'
import type { SetupFeature, SetupItem, SetupItemId, SetupPhone, SetupStatus } from '../../../src/lib/helper/protocol'

const CHECK_MS = 10_000
const CACHE_MS = 5_000
/** MoMo's UAT build, the one momo-perf measures. */
const MOMO_UAT = 'vn.momo.platform.test'
/** Serials come from a phone and go on a command line. */
const SERIAL_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/

export const FEATURE_ITEMS: Record<SetupFeature, SetupItemId[]> = {
  claude: ['claude_code', 'claude_login'],
  feedback: ['webadmin_cli', 'webadmin_login'],
  android: ['adb', 'momo_perf'],
  iphone: ['libimobiledevice', 'momo_perf', 'appium', 'xcode'],
}
export const ITEM_LABEL: Record<SetupItemId, string> = {
  claude_code: 'Claude Code', claude_login: 'đăng nhập Claude', webadmin_cli: 'Webadmin CLI', webadmin_login: 'đăng nhập Webadmin',
  adb: 'adb', momo_perf: 'momo-perf', libimobiledevice: 'libimobiledevice', appium: 'Appium', xcode: 'Xcode',
}
export const XCODE_NOTE = 'Muốn app tự bấm: tự tải Xcode từ App Store'
export const MOMO_PERF_NOTE = 'Chạy lệnh cài trong Terminal, rồi bấm Tải momo-perf và dán mã SHA-256 khi được nhắc'

interface Ran { missing: boolean, timedOut: boolean, ok: boolean, out: string }
function run(bin: string, args: string[]): Promise<Ran> {
  return new Promise(resolve => {
    const child = keep(execFile(bin, args, { timeout: CHECK_MS, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      resolve({ missing: (error as NodeJS.ErrnoException | null)?.code === 'ENOENT', timedOut: !!error?.killed, ok: !error, out: String(stdout ?? '') })
    }))
    child.stdin?.end()
  })
}

type Found = Omit<SetupItem, 'id' | 'label'>
const TOO_SLOW: Found = { ready: false, unknown: true, note: 'Kiểm tra quá lâu, thử lại sau' }
const version = (text: string, re: RegExp): { version?: string } => { const v = re.exec(text)?.[1]; return v ? { version: v } : {} }

/** A command that only has to be there. */
async function tool(bin: string, args: string[], re: RegExp): Promise<Found> {
  const r = await run(bin, args)
  return r.timedOut ? TOO_SLOW : { ready: r.ok, ...(r.ok ? version(r.out, re) : {}) }
}

/** The answer, or "too slow": Webadmin can be busy with a long read. */
function within<T>(work: Promise<T>, late: T): Promise<T> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(late), CHECK_MS)
    work.then(resolve, () => resolve(late)).finally(() => clearTimeout(timer))
  })
}

/** A call that is still going is shared: a slow tool does not get one more process with every check. */
export function shared<T>(work: () => Promise<T>): () => Promise<T> {
  let going: Promise<T> | null = null
  return () => (going ??= work().finally(() => { going = null }))
}
const claudeNow = shared(claudeCodeStatus)
const webadminNow = shared(webadminStatus)

async function claude(): Promise<[Found, Found]> {
  const s = await claudeNow()
  return [
    { ready: s.installed && !!s.version, ...(s.version ? { version: s.version } : {}) },
    { ready: s.loggedIn, ...(s.installed && !s.loggedIn ? { note: `Mở Terminal, chạy ${CLAUDE_LOGIN_COMMAND}` } : {}) },
  ]
}

async function webadmin(): Promise<[Found, Found]> {
  const s = await webadminNow()
  return [{ ready: s.installed }, { ready: s.loggedIn && !s.expired, ...(s.expired ? { note: 'Phiên Webadmin đã hết hạn, cần đăng nhập lại' } : {}) }]
}

async function appium(): Promise<Found> {
  const [v, drivers] = await Promise.all([run('appium', ['--version']), run('appium', ['driver', 'list', '--installed', '--json'])])
  if (v.missing) return { ready: false }
  if (v.timedOut || drivers.timedOut) return TOO_SLOW
  // It is there but does not start: usually a Node.js it no longer supports
  if (!v.ok) return { ready: false, note: `Appium không chạy được với Node.js ${process.version}` }
  let has = false
  try { has = 'xcuitest' in (JSON.parse(drivers.out.slice(drivers.out.indexOf('{'))) as object) } catch { /* no driver list */ }
  return { ready: has, ...version(v.out, /^(\d+\.\d+\.\d+)/m), ...(has ? {} : { note: 'Thiếu driver xcuitest' }) }
}

/** Without xcodebuild: on a Mac with no developer tools, calling it opens an install window. */
async function xcode(applications: string): Promise<Found> {
  const picked = /^(\/.+\.app)\/Contents\/Developer/.exec((await run('xcode-select', ['-p'])).out)?.[1]
  const app = [picked, join(applications, 'Xcode.app')].find(p => p && existsSync(p))
  if (!app) return { ready: false, note: XCODE_NOTE }
  return { ready: true, ...version((await run('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', join(app, 'Contents', 'version.plist')])).out, /^(\d[\d.]*)/) }
}

export const hasHomebrew = async (): Promise<boolean> => (await run('brew', ['--version'])).ok

/** "R58N30ABC41VZ" → "R58N…41VZ"; a short one keeps its last 3 at most, and never more than half. */
export const shortSerial = (serial: string): string => (serial.length > 9 ? `${serial.slice(0, 4)}…${serial.slice(-4)}` : `…${serial.slice(serial.length - Math.min(3, Math.floor(serial.length / 2)))}`)

/** Lines of `adb devices -l`: "R58N30ABC41VZ  device usb:1-1 product:x model:Pixel_8 device:y" */
export function parseAdbDevices(text: string): Array<{ serial: string, name: string, state: SetupPhone['state'] }> {
  return text.split(/\r?\n/).flatMap(line => {
    const m = /^(\S+)\s+(device|unauthorized|authorizing|offline|connecting|recovery|sideload|no permissions)\b(.*)$/.exec(line)
    if (!m || !SERIAL_RE.test(m[1])) return []
    const state = m[2] === 'device' ? 'ready' as const : m[2] === 'unauthorized' || m[2] === 'authorizing' ? 'unauthorized' as const : 'offline' as const
    return [{ serial: m[1], name: clean(/\bmodel:(\S+)/.exec(m[3])?.[1] ?? '').replace(/_/g, ' ').slice(0, 40), state }]
  })
}

const ANDROID_NOTE = { unauthorized: 'Mở khóa máy, bấm Cho phép.', offline: 'Rút cáp rồi cắm lại.' }
async function androidPhones(): Promise<SetupPhone[]> {
  const found = parseAdbDevices((await run('adb', ['devices', '-l'])).out).slice(0, 10)
  return Promise.all(found.map(async (p): Promise<SetupPhone> => {
    const phone = { kind: 'android' as const, name: p.name, serial: shortSerial(p.serial), state: p.state }
    if (p.state !== 'ready') return { ...phone, note: ANDROID_NOTE[p.state as keyof typeof ANDROID_NOTE] }
    const app = await run('adb', ['-s', p.serial, 'shell', 'pm', 'path', MOMO_UAT])
    if (app.timedOut) return phone
    const momoUat = app.out.startsWith('package:')
    return { ...phone, momoUat, ...(momoUat ? {} : { note: 'Chưa có app MoMo bản UAT.' }) }
  }))
}

async function iPhones(): Promise<SetupPhone[]> {
  const ids = (await run('idevice_id', ['-l'])).out.split(/\s+/).filter(id => SERIAL_RE.test(id)).slice(0, 10)
  return Promise.all(ids.map(async (id): Promise<SetupPhone> => {
    // -s: without the trusted connection, so the phone is not asked to trust this Mac
    const name = clean((await run('ideviceinfo', ['-s', '-u', id, '-k', 'DeviceName'])).out).trim()
    return { kind: 'iphone', name: name.slice(0, 40), serial: shortSerial(id), state: 'plugged_in', note: 'Nếu iPhone hỏi, bấm Tin cậy.' }
  }))
}
export const findPhones = async (android = true): Promise<SetupPhone[]> => (await Promise.all([android ? androidPhones() : [], iPhones()])).flat()

/** Does adb's own server run already? Any `adb devices` would start it, and it stays. */
function adbRunning(): Promise<boolean> {
  const port = Number(process.env.ANDROID_ADB_SERVER_PORT) || 5037
  return new Promise(resolve => {
    const socket = connect({ port, host: '127.0.0.1', timeout: 1000 })
    const end = (yes: boolean) => { socket.destroy(); resolve(yes) }
    socket.once('connect', () => end(true)).once('error', () => end(false)).once('timeout', () => end(false))
  })
}

export interface CheckOptions {
  nodeVersion?: string
  applications?: string
  /** Only for a command typed in the terminal: a page must not start anything that keeps running. */
  mayStartAdb?: boolean
}

/** Every check at once; each has its own time limit. */
export async function checkMachine(o: CheckOptions = {}): Promise<SetupStatus> {
  const nodeVersion = o.nodeVersion ?? process.versions.node
  const nodeOk = fitsAppium(nodeVersion)
  const seeAndroid = o.mayStartAdb || await adbRunning()
  const [[claude_code, claude_login], [webadmin_cli, webadmin_login], adb, momo_perf, libimobiledevice, appiumItem, xcodeItem, phones] = await Promise.all([
    within(claude(), [TOO_SLOW, TOO_SLOW]),
    within(webadmin(), [TOO_SLOW, TOO_SLOW]),
    tool('adb', ['version'], /^Version (\d[\d.]*)/m),
    tool('momo-perf', ['--help'], /(?!)/).then((f): Found => (f.ready || f.unknown ? f : { ...f, note: MOMO_PERF_NOTE })),
    tool('idevice_id', ['--version'], /(\d+\.\d+(?:\.\d+)?)/),
    appium(), xcode(o.applications ?? '/Applications'), findPhones(seeAndroid),
  ])
  const found: Record<SetupItemId, Found> = { claude_code, claude_login, webadmin_cli, webadmin_login, adb, momo_perf, libimobiledevice, appium: appiumItem, xcode: { ...xcodeItem, optional: true } }
  const feature = (name: SetupFeature) => {
    const items = FEATURE_ITEMS[name].map((id): SetupItem => ({ id, label: ITEM_LABEL[id], ...found[id] }))
    return { ready: items.every(i => i.ready || i.optional), items }
  }
  return { platform: process.platform, node: { version: nodeVersion, ok: nodeOk, ...(nodeOk ? {} : { note: `${APPIUM_NODE}.` }) }, features: { claude: feature('claude'), feedback: feature('feedback'), android: feature('android'), iphone: feature('iphone') }, phones, ...(adb.ready && !seeAndroid ? { adbStopped: true as const } : {}) }
}

/** The same answer for calls close together, so a page that keeps asking does not keep starting commands. */
export function cachedCheck(check: () => Promise<SetupStatus> = checkMachine, now: () => number = Date.now): () => Promise<SetupStatus> {
  let last: { at: number, value: SetupStatus } | null = null
  let going: Promise<SetupStatus> | null = null
  return () => {
    if (going) return going
    if (last && now() - last.at < CACHE_MS) return Promise.resolve(last.value)
    going = check().then(value => { last = { at: now(), value }; return value }).finally(() => { going = null })
    return going
  }
}
