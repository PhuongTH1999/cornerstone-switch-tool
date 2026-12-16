// `npx @momo-platform/app-hub-helper`: checks this machine, shows the pairing code, then waits for App Hub.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { claudeCodeStatus } from '../../../server/claudeCode'
import { killChildren, stopChildren } from '../../../server/children'
import { closeWebadmin, webadminStatus } from '../../../server/webadminProxy'
import { CLAUDE_INSTALL_URL, CLAUDE_LOGIN_COMMAND } from '../../../src/lib/ai/claudeCode'
import { HELPER_ORIGINS, HELPER_PACKAGE, HELPER_PORT, PAIR_CODE_TTL_MS } from '../../../src/lib/helper/protocol'
import { SavedConversations } from './conversations'
import { TerminalConfirm } from './confirm'
import { parseOrigin } from './origin'
import { Pairing } from './pairing'
import { createHelper } from './server'

/** Filled in by build.mjs from package.json. */
declare const HELPER_VERSION: string

const HELP = `App Hub Helper ${HELPER_VERSION}
Cầu nối để App Hub trên web dùng Claude Code và Webadmin CLI của bạn, trên máy này.

Cách dùng: npx ${HELPER_PACKAGE} [tuỳ chọn]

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

function readArgs(): string[] {
  let values: { origin?: string[], help?: boolean, version?: boolean }
  try {
    values = parseArgs({ options: { origin: { type: 'string', multiple: true }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } }).values
  } catch {
    return fail(`Tuỳ chọn không đúng.\n\n${HELP}`, 2)
  }
  if (values.help) { say(HELP); process.exit(0) }
  if (values.version) { say(HELPER_VERSION); process.exit(0) }
  return (values.origin ?? []).map(text => parseOrigin(text) ?? fail(`--origin không hợp lệ: ${text}\nCần địa chỉ đầy đủ, ví dụ http://localhost:5199. Không dùng dấu *.`, 2))
}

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
  const origins = [...HELPER_ORIGINS, ...readArgs()]
  const canType = !!process.stdin.isTTY
  const confirm = new TerminalConfirm({ canAsk: canType && !!process.stdout.isTTY, say })
  const pairing = new Pairing({
    file: join(homedir(), '.app-hub', 'helper.json'),
    onCode: code => {
      const known = pairing.origins().length > 0
      say()
      say(known ? 'Trình duyệt mới thì nhập mã này trên App Hub:' : 'Nhập mã này trên App Hub:')
      say(`\n    ${pink(`${code.slice(0, 3)} ${code.slice(3)}`)}\n`)
      say(dim(`Mã dùng 1 lần, hết hạn sau ${PAIR_CODE_TTL_MS / 60_000} phút.${canType ? ' Bấm Enter để lấy mã mới.' : ''}`))
    },
    onSaveFailed: () => warn('Không lưu được ghép nối vào ~/.app-hub/helper.json: lần sau có thể phải nhập mã lại.'),
  })
  const server = createHelper({
    version: HELPER_VERSION, pairing, origins,
    conversations: new SavedConversations(join(homedir(), '.app-hub', 'helper-chats.json')),
    confirm: confirm.ask,
    onPaired: origin => { say(); ok(`Đã kết nối với ${origin}. Lần sau trình duyệt này không cần mã.`) },
    onUnpaired: origin => { say(); say(`Đã ngắt kết nối với ${origin}.`) },
  })

  let stopping = false
  // npx can pass on the same Ctrl+C twice: the second one must not cut the clean-up short
  const stop = async (): Promise<void> => {
    if (stopping) return
    stopping = true
    say(`\n${dim('Đang tắt App Hub Helper…')}`)
    server.close()
    server.closeAllConnections()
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

  server.once('error', (err: NodeJS.ErrnoException) => fail(err.code === 'EADDRINUSE'
    ? `Cổng ${HELPER_PORT} trên máy này đang bận. Có thể App Hub Helper đang chạy ở một cửa sổ khác: dùng cửa sổ đó, hoặc tắt nó rồi chạy lại.`
    : `Không mở được App Hub Helper trên máy này (${err.code ?? 'lỗi không rõ'}).`))
  await new Promise<void>(resolve => { server.listen(HELPER_PORT, '127.0.0.1', resolve) })

  say(`${pink('App Hub Helper')} ${dim('chỉ nghe trên máy này (localhost)')}`)
  for (const origin of origins.slice(HELPER_ORIGINS.length)) say(dim(`Cho thêm trang: ${origin}`))
  await showMachine()
  if (stopping) return
  const known = pairing.origins()
  if (known.length) { say(); ok(`Máy này đã ghép nối với ${known.join(', ')}: trình duyệt cũ không cần nhập mã.`) }
  pairing.newCode()
  say(`\n${dim('Đang chờ App Hub kết nối… Giữ cửa sổ này mở, Ctrl+C để tắt.')}`)
  if (canType) {
    createInterface({ input: process.stdin }).on('line', line => {
      // A question waits for its answer first; otherwise Enter alone asks for a new code
      if (confirm.typed(line) || line.trim()) return
      if (!pairing.newCode()) warn('Đã nhập sai quá nhiều lần. Bấm Ctrl+C rồi chạy lại helper.')
    })
  }
}

main().catch(() => fail('App Hub Helper gặp lỗi và phải dừng.'))
