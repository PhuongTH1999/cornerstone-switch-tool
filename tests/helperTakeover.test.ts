// The real helper program taking over from one that still runs, on a port and in a home folder of its own.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build, type BuildOptions } from 'esbuild'
import { Pairing } from '../packages/app-hub-helper/src/pairing'
import { createHelper } from '../packages/app-hub-helper/src/server'
import { HELPER_ORIGINS, HELPER_PORT } from '../src/lib/helper/protocol'

const PAGE = HELPER_ORIGINS[0]

async function freePort(): Promise<number> {
  const s = createServer()
  await new Promise<void>(resolve => { s.listen(0, '127.0.0.1', resolve) })
  const { port } = s.address() as AddressInfo
  await new Promise(resolve => { s.close(resolve) })
  return port
}

/** The helper as it is handed out, only with another port. */
async function program(file: string, port: number): Promise<void> {
  const { options } = await import(pathToFileURL(join(process.cwd(), 'packages', 'app-hub-helper', 'build.mjs')).href) as { options: BuildOptions }
  await build({
    ...options, outfile: file, logLevel: 'silent',
    plugins: [{ name: 'port', setup: b => b.onLoad({ filter: /helper\/protocol\.ts$/ }, a => {
      const text = readFileSync(a.path, 'utf8')
      assert.ok(text.includes(`HELPER_PORT = ${HELPER_PORT}`))
      return { contents: text.replace(`HELPER_PORT = ${HELPER_PORT}`, `HELPER_PORT = ${port}`), loader: 'ts' }
    }) }],
  })
}

test('a page disconnected in the old helper while the new one waits stays disconnected', async () => {
  const home = mkdtempSync(join(tmpdir(), 'helper-takeover-'))
  const port = await freePort()
  const file = join(home, 'new.cjs')
  await program(file, port)
  writeFileSync(join(home, 'window.cjs'), 'process.stdin.isTTY = true; process.stdout.isTTY = true')

  let code = ''
  const pairing = new Pairing({ file: join(home, '.app-hub', 'helper.json'), onCode: c => { code = c } })
  const pair = () => { pairing.newCode(); const r = pairing.pair(PAGE, code); assert.ok(r.ok); return r }
  const gone = pair()
  const kept = pair()
  const old = createHelper({ version: '0.0.1', pairing, origins: HELPER_ORIGINS })
  await new Promise<void>(resolve => { old.listen(port, '127.0.0.1', resolve) })

  const child = spawn(process.execPath, ['-r', join(home, 'window.cjs'), file], { env: { HOME: home, PATH: join(home, 'bin') }, stdio: ['pipe', 'pipe', 'pipe'] })
  const ended = new Promise(resolve => { child.once('close', resolve) })
  let text = ''
  for (const s of [child.stdout, child.stderr]) s.setEncoding('utf8').on('data', (t: string) => { text += t })
  const shows = async (words: string) => {
    for (let i = 0; i < 200 && !text.includes(words); i++) await new Promise(resolve => { setTimeout(resolve, 50) })
    assert.ok(text.includes(words), `${words}\n---\n${text}`)
  }
  const call = (path: string, token: string, method = 'GET') => fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { Origin: PAGE, Authorization: `Bearer ${token}` } })
  try {
    await shows('Đang chờ bản App Hub Helper kia tắt')
    assert.doesNotMatch(text, /[Nn]hập mã này/, 'no code before the port is its own')
    assert.equal((await call('/helper/unpair', gone.token, 'POST')).status, 200)
    await new Promise(resolve => { old.close(resolve); old.closeAllConnections() })
    await shows('nhập mã này trên App Hub')
    assert.equal((await call('/helper/unpair', gone.token, 'POST')).status, 401, 'still disconnected')
    assert.equal((await call('/helper/unpair', kept.token, 'POST')).status, 200, 'the other one still works')
  } finally {
    child.kill()
    await ended
    old.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('remove in the real program: not without a terminal, not while a helper runs, not from the page', async () => {
  const home = mkdtempSync(join(tmpdir(), 'helper-remove-'))
  const port = await freePort()
  const file = join(home, 'new.cjs')
  const saved = join(home, '.app-hub', 'helper.json')
  await program(file, port)
  writeFileSync(join(home, 'window.cjs'), 'process.stdin.isTTY = true; process.stdout.isTTY = true')
  mkdirSync(join(home, '.app-hub')); writeFileSync(saved, '{}')
  const start = async (window: boolean, type?: string) => {
    const child = spawn(process.execPath, [...(window ? ['-r', join(home, 'window.cjs')] : []), file, 'remove'], { env: { HOME: home, PATH: join(home, 'bin') }, stdio: ['pipe', 'pipe', 'pipe'] })
    let text = ''
    for (const s of [child.stdout, child.stderr]) s.setEncoding('utf8').on('data', (t: string) => {
      text += t
      // A person needs longer than half a second to answer
      if (type !== undefined && t.includes('[y/N]')) setTimeout(() => child.stdin.write(type), 700)
    })
    if (!window) child.stdin.end('y\ny\n')
    const code = await new Promise(resolve => { child.once('close', resolve) })
    return { code, text }
  }
  try {
    const blind = await start(false)
    assert.deepEqual([blind.code, existsSync(saved)], [1, true])
    assert.match(blind.text, /Chưa xóa gì/)

    let code = ''
    const pairing = new Pairing({ file: join(home, 'old.json'), onCode: c => { code = c } })
    pairing.newCode()
    const paired = pairing.pair(PAGE, code)
    assert.ok(paired.ok)
    const old = createHelper({ version: '0.0.1', pairing, origins: HELPER_ORIGINS })
    await new Promise<void>(resolve => { old.listen(port, '127.0.0.1', resolve) })
    const busy = await start(true, 'y\n')
    assert.deepEqual([busy.code, existsSync(saved)], [1, true])
    assert.match(busy.text, /Bấm Ctrl\+C ở cửa sổ đó/)
    for (const method of ['GET', 'POST']) assert.equal((await fetch(`http://127.0.0.1:${port}/helper/remove`, { method, headers: { Origin: PAGE, Authorization: `Bearer ${paired.token}` } })).status, 404)
    await new Promise(resolve => { old.close(resolve); old.closeAllConnections() })

    const no = await start(true, '\n')
    assert.deepEqual([no.code, existsSync(saved)], [0, true], no.text)
    const yes = await start(true, 'y\n')
    assert.deepEqual([yes.code, existsSync(saved)], [0, false], yes.text)
  } finally { rmSync(home, { recursive: true, force: true }) }
})
