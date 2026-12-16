// `remove`: takes App Hub off this machine again, after a y for each step. Only files the helper makes, by name, and only
// tools `setup` wrote down as its own. Never a whole folder, never --force, never Homebrew or Node.js.
import { lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { REMOVE_NOTE } from '../../../src/lib/helper/protocol'
import { install } from './install'
import { Installed, TOOLS, appiumDrivers, isInstalled, npmPrefix, type Recorded } from './installed'
import { clean } from './text'

/** Everything the helper writes in ~/.app-hub. */
const FILES: Record<string, string> = {
  'helper.json': 'các trình duyệt đã ghép nối',
  'helper-chats.json': 'mã của các cuộc trò chuyện',
  'ai-usage-claude_code.json': 'số lượt hỏi Claude Code trong ngày',
  // Only when no tool is written in it; otherwise step 2 needs it, and drops it with the last tool
  'installed.json': 'danh sách công cụ, đang trống',
}
/** Left behind only if the helper was cut off in the middle of saving. */
const HALF_SAVED = /^(helper|helper-chats|installed)\.json\.\d+\.tmp$/

export interface RemoveIo {
  write: (text: string) => void
  ok: (text: string) => void
  warn: (text: string) => void
  dim: (text: string) => string
  mark: { down: string, done: string, failed: string }
  /** True only for a y typed in this terminal. */
  confirm: (question: string) => Promise<boolean>
  /** Is the helper's port still free of a helper? Asked again right before anything is deleted. */
  stillOff: () => Promise<boolean>
  signal: AbortSignal
  folder?: string
}

const names = (folder: string): string[] => { try { return readdirSync(folder).sort() } catch { return [] } }
const isFolder = (path: string): boolean => { try { return lstatSync(path).isDirectory() } catch { return false } }

/** True when nothing that was asked for failed. */
export async function removeAll(io: RemoveIo): Promise<boolean> {
  const folder = io.folder ?? join(homedir(), '.app-hub')
  const say = (text: string) => io.write(`${text}\n`)
  const record = new Installed(join(folder, 'installed.json'))
  let fine = true

  // ---------- 1. files ----------
  say(`${REMOVE_NOTE}\n`)
  say('Bước 1: dữ liệu App Hub trên máy này')
  const recorded = record.read()
  const files = names(folder).filter(n => !(n === 'installed.json' && recorded?.length) && (Object.hasOwn(FILES, n) || HALF_SAVED.test(n)) && !isFolder(join(folder, n)))
  if (!files.length) say(io.dim('  Không có gì để xóa.'))
  else {
    for (const n of files) say(`  ~/.app-hub/${n}${FILES[n] ? io.dim(`: ${FILES[n]}`) : ''}`)
    if (!await io.confirm('Xóa các file này?')) say(io.dim('  Giữ lại.'))
    else if (io.signal.aborted) return false
    else if (!await io.stillOff()) {
      io.warn('App Hub Helper vừa được mở lại nên chưa xóa gì. Tắt nó bằng Ctrl+C rồi chạy lại lệnh này.')
      return false
    } else {
      for (const n of files) try { unlinkSync(join(folder, n)) } catch { fine = false; io.warn(`Không xóa được ~/.app-hub/${n}`) }
      // Only when empty: it is where Claude Code runs
      try { rmdirSync(join(folder, 'claude-code')) } catch { /* not there, or not empty */ }
      if (fine) io.ok('Đã xóa. Lần sau, mọi trình duyệt phải nhập mã mới.')
    }
  }
  if (io.signal.aborted) return false

  // ---------- what stays ----------
  say('\nKhông xóa, bạn tự quyết định:')
  say('  Đăng nhập Claude: muốn đăng xuất, chạy claude auth logout')
  say('  Đăng nhập Webadmin: muốn đăng xuất, chạy webadmin logout')
  say('  Lịch sử chat do Claude Code lưu: trong ~/.claude/projects, thư mục có tên kết thúc bằng app-hub-claude-code')
  say(`  Key AI đã lưu qua yarn dev (nếu có): ${process.platform === 'darwin' ? 'trong Keychain của máy, tên bắt đầu bằng app-hub-' : 'trong ~/.app-hub, tên kết thúc bằng -key'}`)
  const others = names(folder).filter(n => !Object.hasOwn(FILES, n) && !HALF_SAVED.test(n))
  if (others.length) say(`  File khác trong ~/.app-hub: ${others.slice(0, 20).map(clean).join(', ')}`)

  // ---------- 2. tools ----------
  say('\nBước 2: công cụ do lệnh setup đã cài')
  if (!recorded?.length) say(io.dim('  Không có danh sách: setup chưa cài gì, hoặc là bản cũ chưa ghi lại. Các công cụ trên máy được giữ nguyên.'))
  else fine = await tools(recorded, record, io) && fine

  // Only when nothing is left in it
  try { rmdirSync(folder) } catch { /* not there, or not empty */ }
  return fine && !io.signal.aborted
}

async function tools(recorded: Recorded[], record: Installed, io: RemoveIo): Promise<boolean> {
  const say = (text: string) => io.write(`${text}\n`)
  say(io.dim('  Đang kiểm tra…'))
  const has = new Set(recorded.map(r => r.id))
  const prefix = recorded.some(r => TOOLS[r.id].npm) ? await npmPrefix() : ''
  const list: Recorded[] = []
  for (const id of (Object.keys(TOOLS) as Array<keyof typeof TOOLS>).filter(t => has.has(t))) {
    const r = recorded.find(x => x.id === id)!
    const { label, npm } = TOOLS[id]
    // npm removes from the Node.js in use now: only when that is surely the one setup installed it with
    if (npm && (!r.prefix || !prefix)) { io.warn(`${label}: không rõ được cài với bản Node.js nào nên giữ lại. Muốn gỡ thì tự chạy: ${TOOLS[id].uninstall.join(' ')}`); continue }
    if (npm && r.prefix !== prefix) {
      io.warn(`${label}: được cài với một bản Node.js khác (${clean(r.prefix!).slice(0, 200)}). Chuyển sang bản đó rồi chạy lại lệnh này.`)
      continue
    }
    const there = await isInstalled(id)
    if (io.signal.aborted) return false
    if (there === null) { io.warn(`${label}: chưa kiểm tra được nên giữ lại.`); continue }
    if (!there) { record.drop(id); continue }
    if (id === 'appium') {
      const more = (await appiumDrivers())?.filter(d => d !== 'xcuitest' || !list.some(x => x.id === 'appium_driver'))
      if (!more) { io.warn('Appium: chưa kiểm tra được các driver nên giữ lại.'); continue }
      if (more.length) { io.warn(`Appium: giữ lại vì còn driver bạn tự cài (${more.slice(0, 10).map(clean).join(', ')}).`); continue }
    }
    list.push(r)
  }
  if (!list.length) { say(io.dim('  Không có gì để gỡ.')); return true }

  for (const { id } of list) say(`  ${TOOLS[id].label}${io.dim(`: ${TOOLS[id].uninstall.join(' ')}`)}`)
  if (list.some(r => r.id === 'claude_code' || r.id === 'webadmin_cli')) io.warn('Muốn đăng xuất Claude hay Webadmin thì làm trước khi gỡ: gỡ rồi sẽ không còn lệnh đăng xuất.')
  if (!await io.confirm('Gỡ tất cả công cụ trong danh sách này?')) {
    say(io.dim('  Giữ lại. Danh sách vẫn còn, chạy lại lệnh này khi muốn gỡ.'))
    return true
  }
  let fine = true
  for (const { id } of list) {
    if (io.signal.aborted) return false
    const { label, uninstall } = TOOLS[id]
    // Without its driver gone, Appium would leave it behind with nothing to remove it
    if (id === 'appium' && record.read()?.some(r => r.id === 'appium_driver')) { io.warn('Appium: giữ lại vì chưa gỡ được driver.'); continue }
    io.write(`${io.mark.down} ${label}: đang gỡ… `)
    const r = await install(uninstall)
    if (io.signal.aborted) return false
    const gone = r.ok && await isInstalled(id) === false
    say(gone ? io.mark.done : io.mark.failed)
    if (gone) record.drop(id)
    else { fine = false; say(`  ${r.ok ? `Vẫn còn trên máy. Tự chạy để xem lỗi: ${uninstall.join(' ')}` : r.why()}`) }
  }
  if (has.has('libimobiledevice')) say(io.dim('Thư viện Homebrew cài kèm được giữ lại. Xem thử phần nào không còn dùng: brew autoremove --dry-run'))
  return fine
}
