// The commands started for a person (claude, webadmin, npm), so they can be stopped together when the server stops.
import type { ChildProcess } from 'node:child_process'

const alive = new Set<ChildProcess>()

/** Remembers a command until it ends. */
export function keep<T extends ChildProcess>(child: T): T {
  alive.add(child)
  const gone = () => { alive.delete(child) }
  child.once('close', gone)
  // Never started: there is nothing to stop
  child.once('error', () => { if (child.pid === undefined) gone() })
  return child
}

/** For process 'exit', where nothing can wait. */
export const killChildren = (): void => { for (const child of alive) child.kill('SIGKILL') }

/** Asks every running command to stop, forces the ones still there after graceMs, and waits until all are gone. */
export async function stopChildren(graceMs = 3000): Promise<void> {
  if (!alive.size) return
  const gone = Promise.all([...alive].map(child => new Promise<void>(resolve => { child.once('close', () => resolve()) })))
  for (const child of alive) child.kill('SIGTERM')
  const timer = setTimeout(killChildren, graceMs)
  await gone
  clearTimeout(timer)
}
