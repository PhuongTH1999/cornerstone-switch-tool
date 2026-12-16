// `npx @momo-platform/app-hub-helper`: checks this machine, shows the pairing code, then waits for App Hub.
import type { Server } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { claudeCodeStatus } from '../../../server/claudeCode'
import { killChildren, stopChildren } from '../../../server/children'
import { closeWebadmin, webadminStatus } from '../../../server/webadminProxy'
import { CLAUDE_INSTALL_URL, CLAUDE_LOGIN_COMMAND } from '../../../src/lib/ai/claudeCode'
import { HELPER_ORIGINS, HELPER_PORT, PAIR_CODE_TTL_MS, SETUP_FEATURES, SETUP_FEATURE_NAME, type SetupFeature } from '../../../src/lib/helper/protocol'
import { SavedConversations } from './conversations'
import { TerminalConfirm } from './confirm'
import { parseOrigin } from './origin'
import { Pairing } from './pairing'
import { createHelper } from './server'
import { Installed, isInstalled } from './installed'
import { installPerf } from './perf'
import { removeAll } from './remove'
import { ownBuild, whoIsRunning } from './running'
import { finishSetup, runSetup, type SetupIo } from './setup'
import { withoutPackageBins } from './text'

/** Filled in by build.mjs from package.json. */
declare const HELPER_VERSION: string

const HELP = `App Hub Helper ${HELPER_VERSION}
Cầu nối để App Hub trên web dùng Claude Code và Webadmin CLI của bạn, trên máy này.

Cách dùng: npx <địa chỉ trên App Hub> [setup <tính năng> | remove] [tuỳ chọn]

  setup all        Cài phần còn thiếu cho mọi tính năng, rồi chạy helper
${SETUP_FEATURES.map(f => `  ${`setup ${f}`.padEnd(17)}${SETUP_FEATURE_NAME[f]}`).join('\n')}
  remove           Xóa dữ liệu App Hub và gỡ công cụ do setup cài, hỏi trước từng bước

  --origin <url>   Cho thêm một trang được kết nối (để thử). Dùng được nhiều lần.
  --version        Hiện phiên bản
  --help           Hiện hướng dẫn này`

const color = !!process.stdout.isTTY && !process.env.NO_COLOR
const paint = (code: string) => (text: string): string => (color ? `\u001b[${code}m${text}\u001b[0m` : text)
const bold = paint('1')
const dim = paint('2')
const green = paint('32')
const yellow = paint('33')
const pink = paint('1;95')
const say = (text = ''): void => { process.stdout.write(`${text}\n`) }
const ok = (text: string): void => say(`${green('✓')} ${text}`)
const warn = (text: string): void => say(`${yellow('!')} ${text}`)

function fail(message: string, status = 1): never {
  process.stderr.write(`${message}\n`)
  process.exit(status)
}

type SetupTarget = SetupFeature | 'all'
const isTarget = (v: string | undefined): v is SetupTarget => v === 'all' || (SETUP_FEATURES as readonly string[]).includes(v ?? '')

function readArgs(): { origins: string[], setup: SetupTarget | null, remove: boolean } {
  let values: { origin?: string[], help?: boolean, version?: boolean }
  let words: string[]
  try {
    const parsed = parseArgs({ allowPositionals: true, options: { origin: { type: 'string', multiple: true }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } })
    values = parsed.values
    words = parsed.positionals
  } catch {
    return fail(`Tuỳ chọn không đúng.\n\n${HELP}`, 2)
  }
  if (values.help) { say(HELP); process.exit(0) }
  if (values.version) { say(HELPER_VERSION); process.exit(0) }
  const target = words[1]
  const remove = words.length === 1 && words[0] === 'remove'
  if (words.length && !remove && (words[0] !== 'setup' || words.length !== 2 || !isTarget(target))) return fail(`Lệnh không đúng. Dùng remove, hoặc setup với một trong: all, ${SETUP_FEATURES.join(', ')}.\n\n${HELP}`, 2)
  const origins = (values.origin ?? []).map(text => parseOrigin(text) ?? fail(`--origin không hợp lệ: ${text}\nCần địa chỉ đầy đủ, ví dụ http://localhost:5199. Không dùng dấu *.`, 2))
  return { origins, setup: isTarget(target) ? target : null, remove }
}

/** Waits for Enter. Keys pressed before the question was on screen do not count. */
const enter = (signal: AbortSignal): Promise<void> => new Promise(resolve => {
  const from = Date.now()
  const lines = createInterface({ input: process.stdin })
  const end = () => { signal.removeEventListener('abort', end); lines.close(); resolve() }
  lines.on('line', () => { if (Date.now() - from > 300) end() })
  signal.addEventListener('abort', end, { once: true })
})

async function showMachine(): Promise<void> {
  say(dim('Đang kiểm tra máy…'))
  const [claude, webadmin] = await Promise.all([claudeCodeStatus(), webadminStatus()])
  const later = dim('(làm sau, ngay trong chat)')
  if (!claude.installed) warn(`Claude Code: chưa cài. Xem ${CLAUDE_INSTALL_URL}`)
  else if (!claude.loggedIn) warn(`Claude Code: chưa đăng nhập. Mở một cửa sổ Terminal khác, chạy: ${bold(CLAUDE_LOGIN_COMMAND)}`)
  else ok(`Claude Code: đã đăng nhập${claude.plan ? `, gói ${claude.plan}` : ''}`)
  if (!webadmin.installed) warn(`Webadmin CLI: chưa cài ${later}`)
  else {
    ok('Webadmin CLI: đã cài')
    if (webadmin.expired) warn(`Webadmin: phiên đã hết hạn ${later}`)
    else if (!webadmin.loggedIn) warn(`Webadmin: chưa đăng nhập ${later}`)
    else ok('Webadmin: đã đăng nhập')
  }
}

async function main(): Promise<void> {
  process.env.PATH = withoutPackageBins(process.env.PATH ?? '')
  const args = readArgs()
  if (args.setup && process.platform !== 'darwin') fail('Lệnh setup hiện chỉ chạy trên macOS. Trên máy này, hãy tự cài từng công cụ.')
  const origins = [...HELPER_ORIGINS, ...args.origins]
  const build = ownBuild(__filename)
  const canType = !!process.stdin.isTTY

  // Before anything is installed: Node.js (one that is too old has stopped at the top of this file), then the helper
  const look = () => whoIsRunning(HELPER_PORT, { version: HELPER_VERSION, build }, args.origins[0])
  if (args.remove && !(canType && process.stdout.isTTY)) fail('Lệnh remove cần một cửa sổ Terminal để hỏi bạn trước khi xóa. Chưa xóa gì.')
  if (args.setup) ok(`Node.js ${process.versions.node}: đạt`)
  const running = await look()
  if (args.remove) {
    if (running.kind === 'same' || running.kind === 'other') fail('App Hub Helper đang chạy ở một cửa sổ Terminal khác. Bấm Ctrl+C ở cửa sổ đó rồi chạy lại lệnh này. Chưa xóa gì.')
    if (running.kind === 'taken') warn(`Cổng ${HELPER_PORT} đang do một chương trình khác dùng, không phải App Hub Helper. Không đụng tới nó.`)
  } else if (running.kind === 'taken') fail(`Cổng ${HELPER_PORT} trên máy này đang bị một chương trình khác dùng, nên App Hub Helper không mở được. Tắt chương trình đó rồi chạy lại lệnh này. Xem đó là gì: lsof -nP -iTCP:${HELPER_PORT}`)
  if (running.kind === 'other' && !args.remove) {
    warn(`App Hub Helper: bản khác${running.version && running.version !== HELPER_VERSION ? ` (${running.version})` : ''} đang chạy ở một cửa sổ Terminal khác. Bấm Ctrl+C ở cửa sổ đó để bản này thay vào.`)
    if (!canType && !args.setup) process.exit(1)
  } else if (running.kind === 'same') {
    ok('App Hub Helper: đang chạy ở cửa sổ khác, đúng bản này')
    if (!args.setup) { say('Quay lại App Hub, bấm Thử lại.'); process.exit(0) }
  } else if (args.setup) ok(`App Hub Helper ${HELPER_VERSION}: chưa chạy, sẽ mở sau khi cài xong`)
  const confirm = new TerminalConfirm({ canAsk: canType && !!process.stdout.isTTY, say })
  /** Set while what is typed is for the momo-perf step. */
  let onLine: ((line: string) => void) | null = null
  let perfLater = false
  let pairing: Pairing | null = null
  let server: Server | null = null

  let stopping = false
  const stopped = new AbortController()
  // npx can pass on the same Ctrl+C twice: the second one must not cut the clean-up short
  const stop = async (): Promise<void> => {
    if (stopping) return
    stopping = true
    stopped.abort()
    say(`\n${dim('Đang tắt App Hub Helper…')}`)
    server?.close()
    server?.closeAllConnections()
    const closed = closeWebadmin()
    await stopChildren()
    // Puts the person's Webadmin environment back when a read was cut off in the middle
    await Promise.race([closed, new Promise(resolve => { setTimeout(resolve, 5000) })])
    say('Đã tắt.')
    process.exit(0)
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => { void stop() })
  process.on('exit', killChildren)
  // The window may be gone before the last line is written
  process.stdout.on('error', () => undefined)

  const io: SetupIo = {
    write: text => { process.stdout.write(text) }, ok, warn, dim, canType: canType && !!process.stdout.isTTY, enter, signal: stopped.signal,
    mark: { down: yellow('↓'), done: green('xong'), failed: yellow('chưa được') },
  }
  const listen = () => {
    if (!canType) return
    createInterface({ input: process.stdin }).on('line', line => {
      // A question waits for its answer first; then the momo-perf step; otherwise Enter alone asks for a new code
      if (confirm.typed(line)) return
      if (onLine) return onLine(line)
      if (!line.trim() && server?.listening && !pairing?.newCode()) warn('Đã nhập sai quá nhiều lần. Bấm Ctrl+C rồi chạy lại helper.')
    })
  }
  const perfStep = async (what: SetupTarget): Promise<boolean> => {
    say()
    const had = await isInstalled('momo_perf')
    const done = await installPerf({ ...io, onLine: fn => { onLine = fn }, downloads: join(homedir(), 'Downloads') })
    if (done && had === false) await new Installed().add('momo_perf')
    perfLater = false
    return stopping ? false : finishSetup(what, io)
  }

  if (args.remove) {
    listen()
    const helperOff = async () => { const { kind } = await look(); return kind === 'free' || kind === 'taken' }
    const fine = await removeAll({ ...io, confirm: text => confirm.question(text, stopped.signal), stillOff: helperOff })
    if (stopping) return
    process.exit(fine ? 0 : 1)
  }

  if (args.setup) {
    const result = await runSetup(args.setup, io)
    if (stopping) return
    perfLater = result.needsPerf
    if (running.kind === 'same') {
      listen()
      const ready = perfLater ? await perfStep(args.setup) : result.ready
      if (stopping) return
      say('\nApp Hub Helper đang chạy ở cửa sổ khác. Quay lại App Hub, bấm Kiểm tra lại.')
      process.exit(ready ? 0 : 1)
    }
    say()
  }
  if (running.kind === 'other' && (await look()).kind !== 'free') {
    if (!canType) fail('Bản App Hub Helper kia vẫn đang chạy. Tắt nó rồi chạy lại lệnh này.')
    warn('Đang chờ bản App Hub Helper kia tắt. Bấm Ctrl+C ở cửa sổ đó.')
    while (!stopping && (await look()).kind !== 'free') await new Promise(resolve => { setTimeout(resolve, 1000) })
    if (stopping) return
  }

  // Only now: until the port is free, the other helper can still change what is saved, such as a page being disconnected
  const pairs = new Pairing({
    file: join(homedir(), '.app-hub', 'helper.json'),
    onCode: code => {
      const known = pairs.origins().length > 0
      say()
      say(known ? 'Trình duyệt mới thì nhập mã này trên App Hub:' : 'Nhập mã này trên App Hub:')
      say(`\n    ${pink(`${code.slice(0, 3)} ${code.slice(3)}`)}\n`)
      say(dim(`Mã dùng 1 lần, hết hạn sau ${PAIR_CODE_TTL_MS / 60_000} phút.${canType && !perfLater ? ' Bấm Enter để lấy mã mới.' : ''}`))
    },
    onSaveFailed: () => warn('Không lưu được ghép nối vào ~/.app-hub/helper.json: lần sau có thể phải nhập mã lại.'),
  })
  pairing = pairs
  const http = createHelper({
    version: HELPER_VERSION, build, pairing: pairs, origins,
    conversations: new SavedConversations(join(homedir(), '.app-hub', 'helper-chats.json')),
    confirm: confirm.ask,
    onPaired: origin => { say(); ok(`Đã kết nối với ${origin}. Lần sau trình duyệt này không cần mã.`) },
    onUnpaired: origin => { say(); say(`Đã ngắt kết nối với ${origin}.`) },
  })
  server = http

  http.once('error', (err: NodeJS.ErrnoException) => fail(err.code === 'EADDRINUSE'
    ? `Cổng ${HELPER_PORT} trên máy này đang bận. Có thể App Hub Helper đang chạy ở một cửa sổ khác: dùng cửa sổ đó, hoặc tắt nó rồi chạy lại.`
    : `Không mở được App Hub Helper trên máy này (${err.code ?? 'lỗi không rõ'}).`))
  await new Promise<void>(resolve => { http.listen(HELPER_PORT, '127.0.0.1', resolve) })

  say(`${pink('App Hub Helper')} ${dim('chỉ nghe trên máy này (localhost)')}`)
  for (const origin of origins.slice(HELPER_ORIGINS.length)) say(dim(`Cho thêm trang: ${origin}`))
  if (!args.setup) await showMachine()
  if (stopping) return
  const known = pairs.origins()
  if (known.length) { say(); ok(`Máy này đã ghép nối với ${known.join(', ')}: trình duyệt cũ không cần nhập mã.`) }
  pairs.newCode()
  say(`\n${dim('Đang chờ App Hub kết nối… Giữ cửa sổ này mở khi dùng App Hub, Ctrl+C để tắt.')}`)
  listen()
  if (args.setup && perfLater) {
    await perfStep(args.setup)
    if (!stopping) say(`\n${dim('Helper vẫn đang chạy. Bấm Enter để lấy mã mới.')}`)
  }
}

main().catch(() => fail('App Hub Helper gặp lỗi và phải dừng.'))
