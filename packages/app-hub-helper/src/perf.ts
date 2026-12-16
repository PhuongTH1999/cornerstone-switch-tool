// momo-perf for `setup android|iphone`. Its download needs the person's App Hub login, which never comes here: they
// download it in the browser and paste the SHA-256 that App Hub shows. Any website can put a file with the right name in
// Downloads, so only the file with exactly that content is installed; the others are never opened or shown.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdtemp, open, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { keep } from '../../../server/children'
import { NPMJS, install } from './install'

const PACKAGE = 'momo-perf-cli'
/** The name App Hub gives it. Browsers add "(1)" when the same file is downloaded again. */
const FILE_RE = /^momo-perf-cli-\d[\w.+-]*(?: ?\(\d{1,3}\))?\.tgz$/
const SHA256_RE = /^[0-9a-f]{64}$/i
const MAX_BYTES = 50 * 1024 * 1024
const MAX_UNPACKED_BYTES = 200 * 1024 * 1024
const MAX_FILES = 20
const LOOK_MS = 1_000
const WAIT_MS = 10 * 60_000

export interface PerfIo {
  write: (text: string) => void
  ok: (text: string) => void
  warn: (text: string) => void
  dim: (text: string) => string
  mark: { down: string, done: string, failed: string }
  /** Where lines typed in this terminal go; null: nowhere. */
  onLine: (fn: ((line: string) => void) | null) => void
  /** Fires on Ctrl+C. */
  signal: AbortSignal
  downloads: string
  lookMs?: number
  waitMs?: number
}

interface Seen { name: string, key: string, mtimeMs: number }

async function look(folder: string): Promise<Seen[]> {
  const found: Seen[] = []
  for (const name of await readdir(folder)) {
    if (!FILE_RE.test(name)) continue
    const s = await lstat(join(folder, name)).catch(() => null)
    if (s?.isFile() && s.size > 0 && s.size <= MAX_BYTES) found.push({ name, key: [name, s.ino, s.size, s.mtimeMs, s.ctimeMs].join('|'), mtimeMs: s.mtimeMs })
  }
  return found.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, MAX_FILES)
}

async function read(folder: string, name: string): Promise<Buffer | null> {
  try {
    // Not through a link, and not waiting on a pipe put there under the same name
    const file = await open(join(folder, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const s = await file.stat()
      return s.isFile() && s.size <= MAX_BYTES ? await file.readFile() : null
    } finally { await file.close() }
  } catch { return null }
}

function tar(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = keep(execFile('/usr/bin/tar', args, { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => { if (error) reject(error); else resolve(stdout) }))
    child.stdin?.end()
  })
}

/** Every path stays inside package/, with no empty, "." or ".." part. */
const plainPath = (entry: string): boolean => {
  const parts = entry.replace(/\/$/, '').split('/')
  return parts[0] === 'package' && parts.every(p => p !== '' && p !== '.' && p !== '..')
}

/** Is this really the momo-perf-cli package? Also false for a broken file, or one that unpacks to far too much. */
export async function isPerfPackage(file: string, bytes: Buffer, maxUnpacked = MAX_UNPACKED_BYTES): Promise<boolean> {
  try {
    await promisify(gunzip)(bytes, { maxOutputLength: maxUnpacked })
    const entries = (await tar(['-tzf', file])).split('\n').filter(Boolean)
    // npm drops the first folder of every path, so a second package.json under another name could win over this one
    if (!entries.every(plainPath) || entries.filter(e => e.toLowerCase() === 'package/package.json').length !== 1) return false
    return (JSON.parse(await tar(['-xzOf', file, 'package/package.json'])) as { name?: unknown }).name === PACKAGE
  } catch { return false }
}

/** Waits for the code and the file that matches it, then installs. True when it was installed. */
export async function installPerf(io: PerfIo): Promise<boolean> {
  io.warn('momo-perf: trên App Hub, mở trang Dev setup, bấm Tải momo-perf, rồi bấm Chép mã kiểm tra')
  io.write('  Dán mã SHA-256 vào đây rồi bấm Enter. Nhấn Enter khi chưa dán gì để bỏ qua.\n')
  // No install command to copy: run by hand, it would take any file of that name
  const later = () => { io.write('  Muốn cài momo-perf: chạy lại lệnh setup.\n') }

  let wanted = ''
  let skipped = false
  let told = false
  let wake = () => {}
  const from = Date.now()
  io.onLine(line => {
    // Also without the marks some terminals put around pasted text
    const text = line.replace(/\u001b\[20[01]~/g, '').trim()
    // Enter pressed before this step was on screen does not count
    if (!text) { if (Date.now() - from < 300) return; skipped = true } else if (SHA256_RE.test(text)) { wanted = text.toLowerCase(); told = false } else {
      io.warn('Đó không phải mã SHA-256 (64 ký tự, chỉ gồm 0-9 và a-f). Bấm Chép mã kiểm tra trên App Hub rồi dán lại.')
      return
    }
    wake()
  })
  /** Files already read, by what they looked like then. */
  const hashes = new Map<string, string>()
  const until = from + (io.waitMs ?? WAIT_MS)
  try {
    while (!skipped && !io.signal.aborted) {
      if (wanted) {
        const code = wanted
        let files: Seen[]
        try { files = await look(io.downloads) } catch (err) {
          const why = (err as NodeJS.ErrnoException).code
          io.warn(why === 'EPERM' || why === 'EACCES'
            ? 'macOS không cho Terminal đọc thư mục Downloads. Cho phép trong Cài đặt hệ thống > Quyền riêng tư và bảo mật > Tệp và thư mục, rồi chạy lại.'
            : 'Không đọc được thư mục Downloads.')
          later()
          return false
        }
        for (const f of files) {
          if (io.signal.aborted) return false
          const known = hashes.get(f.key)
          if (known !== undefined && known !== code) continue
          const bytes = await read(io.downloads, f.name)
          const hash = bytes ? createHash('sha256').update(bytes).digest('hex') : ''
          hashes.set(f.key, hash)
          if (bytes && hash === code) return await installFile(bytes, io)
        }
        if (!told && !skipped) {
          told = true
          io.write(`${io.dim('  Chưa thấy file khớp mã này trong Downloads, vẫn đang tìm. Nếu đã tải xong, hãy tải lại rồi chép mã lại. Nhấn Enter để bỏ qua.')}\n`)
        }
      }
      const left = until - Date.now()
      if (left <= 0) {
        io.warn('momo-perf: chờ quá lâu nên bỏ qua.')
        later()
        return false
      }
      await new Promise<void>(resolve => {
        const end = () => { clearTimeout(timer); io.signal.removeEventListener('abort', end); wake = () => {}; resolve() }
        const timer = setTimeout(end, Math.min(left, io.lookMs ?? LOOK_MS))
        wake = end
        io.signal.addEventListener('abort', end, { once: true })
        if (skipped || io.signal.aborted) end()
      })
    }
  } finally { io.onLine(null) }
  if (!io.signal.aborted) { io.write(`${io.dim('Bỏ qua momo-perf.')}\n`); later() }
  return false
}

/** Installs our own copy of the bytes that matched, whatever happens to the file in Downloads meanwhile. */
async function installFile(bytes: Buffer, io: PerfIo): Promise<boolean> {
  const dir = await mkdtemp(join(tmpdir(), 'app-hub-perf-'))
  try {
    const own = join(dir, `${PACKAGE}.tgz`)
    await writeFile(own, bytes, { mode: 0o600, flag: 'wx' })
    if (!await isPerfPackage(own, bytes)) {
      io.warn('File khớp mã, nhưng bên trong không phải gói momo-perf. Không cài. Báo người quản lý Automation.')
      return false
    }
    if (io.signal.aborted) return false
    io.ok('Đã tìm thấy file khớp mã')
    io.write(`${io.mark.down} momo-perf: đang cài… `)
    // Its own files are all it needs: no install scripts, and anything it may depend on later comes from npmjs
    const r = await install(['npm', 'install', '-g', own, '--ignore-scripts', `--registry=${NPMJS}`])
    if (io.signal.aborted) return false
    io.write(`${r.ok ? io.mark.done : io.mark.failed}\n`)
    if (!r.ok) io.write(`  ${r.why(true)}\n`)
    return r.ok
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
