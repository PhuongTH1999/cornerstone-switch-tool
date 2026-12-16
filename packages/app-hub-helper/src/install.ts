// Runs one command for `setup` or `remove`: an argument array, never a shell, and why it failed in words that say what to do.
import { execFile } from 'node:child_process'
import { keep } from '../../../server/children'
import { clean } from './text'

const INSTALL_MS = 15 * 60_000
export const NPMJS = 'https://registry.npmjs.org/'
export type Command = [bin: 'npm' | 'brew' | 'appium', ...args: string[]]

const INSTALL_ENV = {
  // sudo can then only fail, never ask for the password in the middle of an install
  SUDO_ASKPASS: '/usr/bin/false', NONINTERACTIVE: '1',
  // Only the one thing asked for: nothing else on the Mac is upgraded or removed
  HOMEBREW_NO_ASK: '1', HOMEBREW_NO_INSTALL_UPGRADE: '1', HOMEBREW_NO_INSTALLED_DEPENDENTS_CHECK: '1', HOMEBREW_NO_INSTALL_CLEANUP: '1', HOMEBREW_NO_AUTOREMOVE: '1', HOMEBREW_NO_ENV_HINTS: '1',
  // `appium driver install` runs npm itself
  npm_config_registry: NPMJS, npm_config_fund: 'false', npm_config_audit: 'false',
}

export interface Installed {
  ok: boolean
  /** again: send the person back to `setup` instead of naming the command, when running it by hand would skip a check. */
  why: (again?: boolean) => string
}

/** Why an install failed, in words that say what to do. */
function whyFailed(bin: string, out: string, command: string | null): string {
  if (/Refusing to uninstall/i.test(out)) return 'Phần mềm khác trên máy còn cần nó nên Homebrew không gỡ. Đã giữ lại.'
  if (/EACCES|EPERM/.test(out)) return 'npm không có quyền ghi vào thư mục cài chung. Cách sửa: https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally'
  if (bin === 'npm' && /E401|E403|authenticate/i.test(out)) return 'npm trên máy chưa đăng nhập kho của MoMo. Đăng nhập kho npm của MoMo rồi chạy lại.'
  if (/ENOTFOUND|ETIMEDOUT|ECONNREFUSED|Could not resolve host|network/i.test(out)) return 'Không tải được. Kiểm tra mạng hoặc VPN rồi chạy lại.'
  if (/sudo|administrator/i.test(out)) return `Cần quyền quản trị máy, nên helper không tự làm. ${command ? `Bạn tự chạy: ${command}` : 'Sửa quyền của npm rồi chạy lại lệnh setup.'}`
  const line = out.split('\n').map(l => clean(l).trim()).filter(l => /error/i.test(l) && !/complete log/i.test(l))[0] ?? ''
  return `${command ? `Tự chạy để xem lỗi: ${command}` : 'Chạy lại lệnh setup để thử lại.'}${line ? `\n    ${line.slice(0, 200)}` : ''}`
}

export function install(command: Command): Promise<Installed> {
  return new Promise(resolve => {
    const [bin, ...args] = command
    const child = keep(execFile(bin, args, { timeout: INSTALL_MS, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, ...INSTALL_ENV } }, (error, stdout, stderr) => {
      const out = `${stdout}\n${stderr}\n${error && !stderr ? error.message : ''}`.trim()
      resolve({ ok: !error, why: again => whyFailed(command[0], out, again ? null : command.join(' ')) })
    }))
    child.stdin?.end()
  })
}
