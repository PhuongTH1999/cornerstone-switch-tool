// What `setup` itself put on this machine, so `remove` never offers a tool the person already had.
// Only names are written down. The commands stay in this file: nothing read from the record is ever run.
import { execFile } from 'node:child_process'
import { rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { keep } from '../../../server/children'
import type { Command } from './install'
import { readJson, writePrivateJson } from './privateFile'

const ASK_MS = 30_000

export type ToolId = 'claude_code' | 'webadmin_cli' | 'momo_perf' | 'adb' | 'libimobiledevice' | 'appium_driver' | 'appium'
interface Tool { label: string, uninstall: Command, npm?: string, brew?: string[] }
const npmTool = (label: string, name: string): Tool => ({ label, uninstall: ['npm', 'uninstall', '-g', name], npm: name })
/** In the order they are removed: the driver needs Appium to go. */
export const TOOLS: Record<ToolId, Tool> = {
  claude_code: npmTool('Claude Code', '@anthropic-ai/claude-code'),
  webadmin_cli: npmTool('Webadmin CLI', '@momo-platform/webadmin-cli'),
  momo_perf: npmTool('momo-perf', 'momo-perf-cli'),
  adb: { label: 'adb', uninstall: ['brew', 'uninstall', '--cask', 'android-platform-tools'], brew: ['--cask', 'android-platform-tools'] },
  libimobiledevice: { label: 'libimobiledevice', uninstall: ['brew', 'uninstall', 'libimobiledevice'], brew: ['libimobiledevice'] },
  appium_driver: { label: 'driver xcuitest của Appium', uninstall: ['appium', 'driver', 'uninstall', 'xcuitest'] },
  appium: npmTool('Appium', 'appium'),
}
export const isTool = (v: unknown): v is ToolId => typeof v === 'string' && Object.hasOwn(TOOLS, v)

function ask(bin: string, args: string[]): Promise<{ ok: boolean, ran: boolean, out: string }> {
  return new Promise(resolve => {
    const child = keep(execFile(bin, args, { timeout: ASK_MS, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
      resolve({ ok: !error, ran: !error || (typeof error.code === 'number' && !error.killed), out: String(stdout ?? '') })
    }))
    child.stdin?.end()
  })
}

/** Names of Appium's drivers; null when it cannot say. */
export async function appiumDrivers(): Promise<string[] | null> {
  const r = await ask('appium', ['driver', 'list', '--installed', '--json'])
  try { return r.ok ? Object.keys(JSON.parse(r.out.slice(r.out.indexOf('{'))) as object) : null } catch { return null }
}

/** Does npm, Homebrew or Appium have it? null when that cannot be told. */
export async function isInstalled(id: ToolId): Promise<boolean | null> {
  const tool = TOOLS[id]
  if (tool.npm) {
    const r = await ask('npm', ['ls', '-g', tool.npm, '--depth=0', '--json'])
    try { return Object.hasOwn((JSON.parse(r.out) as { dependencies?: object }).dependencies ?? {}, tool.npm) } catch { return null }
  }
  if (tool.brew) {
    const r = await ask('brew', ['list', '--versions', ...tool.brew])
    return r.ran ? !!r.out.trim() : null
  }
  return (await appiumDrivers())?.includes('xcuitest') ?? null
}

/** Where `npm -g` puts things: another folder for every Node.js when several are installed. */
export async function npmPrefix(): Promise<string> {
  const r = await ask('npm', ['prefix', '-g'])
  return r.ok ? r.out.trim() : ''
}

export interface Recorded { id: ToolId, prefix?: string }

export class Installed {
  constructor(readonly file: string = join(homedir(), '.app-hub', 'installed.json')) {}

  /** null: there is no record, so setup never ran here, or an older one did. */
  read(): Recorded[] | null {
    const list = (readJson(this.file) as { items?: unknown } | null | undefined)?.items
    if (!Array.isArray(list)) return null
    const found = new Map<ToolId, Recorded>()
    for (const v of list as Array<{ id?: unknown, prefix?: unknown } | null>) {
      if (isTool(v?.id)) found.set(v.id, { id: v.id, ...(typeof v.prefix === 'string' && v.prefix ? { prefix: v.prefix } : {}) })
    }
    return [...found.values()]
  }

  async add(id: ToolId): Promise<void> {
    const prefix = TOOLS[id].npm ? await npmPrefix() : ''
    const rest = (this.read() ?? []).filter(r => r.id !== id)
    // Not saved: the tool works, it is only not offered by `remove` later
    try { writePrivateJson(this.file, { items: [...rest, { id, ...(prefix ? { prefix } : {}) }] }) } catch { /* see above */ }
  }

  /** The last one gone takes the record with it. */
  drop(id: ToolId): void {
    const rest = (this.read() ?? []).filter(r => r.id !== id)
    if (rest.length) writePrivateJson(this.file, { items: rest })
    else rmSync(this.file, { force: true })
  }
}
