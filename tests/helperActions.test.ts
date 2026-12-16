// The helper with stand-ins for `claude` and `webadmin` in a temporary home: nothing here reaches a real account.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { HELPER_ORIGINS, MAX_HELPER_CHATS } from '../src/lib/helper/protocol'
import { AI_HEADER, type ChatEvent } from '../src/lib/ai/aiRules'
import type { TerminalAnswer } from '../server/aiProxy'
import { parseLog } from '../src/lib/feedbackLog/parse'

const home = mkdtempSync(join(tmpdir(), 'app-hub-home-'))
const bin = join(home, '.local', 'bin')
const file = (name: string) => join(home, name)
const PAGE = HELPER_ORIGINS[0]

// Question "tool <name> <json>" calls that App Hub tool; "wait" answers once the file `go` exists
const CLAUDE = `#!/usr/bin/env node
const fs = require('fs')
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('2.1.348 (Claude Code)'); process.exit(0) }
let q = ''
process.stdin.on('data', d => { q += d }).on('end', async () => {
  fs.writeFileSync(${JSON.stringify(file('prompt'))}, q)
  fs.writeFileSync(${JSON.stringify(file('system'))}, fs.readFileSync(args[args.indexOf('--system-prompt-file') + 1]))
  fs.writeFileSync(${JSON.stringify(file('prompt-file'))}, JSON.stringify({ path: args[args.indexOf('--system-prompt-file') + 1], mode: fs.statSync(args[args.indexOf('--system-prompt-file') + 1]).mode & 0o777, args }))
  const say = o => console.log(JSON.stringify(o))
  say({ type: 'system', subtype: 'init', model: 'm', mcp_servers: [{ name: 'app-hub', status: 'connected' }] })
  const m = /tool (\\S+) (.*)$/s.exec(q)
  if (m) {
    const s = JSON.parse(args[args.indexOf('--mcp-config') + 1]).mcpServers['app-hub']
    const res = await fetch(s.url, { method: 'POST', headers: { ...s.headers, Authorization: 'Bearer ' + process.env.APP_HUB_MCP_TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: m[1], arguments: JSON.parse(m[2]) } }) })
    await res.text()
  }
  if (q.includes('wait')) while (!fs.existsSync(${JSON.stringify(file('go'))})) await new Promise(r => setTimeout(r, 20))
  say({ type: 'result', subtype: 'success', session_id: '11111111-2222-3333-4444-555555555555', usage: { input_tokens: 1 } })
})
`
// Keeps its environment in a file and writes down every call
const WEBADMIN = `#!/usr/bin/env node
const fs = require('fs')
const a = process.argv.slice(2)
const envFile = ${JSON.stringify(file('env'))}
fs.appendFileSync(${JSON.stringify(file('calls'))}, a.slice(0, 3).join(' ') + '\\n')
const env = fs.readFileSync(envFile, 'utf8')
if (a[0] === 'status') console.log('Auth: Authenticated\\nUser: an@x\\nEnvironment: ' + env)
else if (a[0] === 'env' && fs.existsSync(${JSON.stringify(file('stuck'))}) && a[2] === 'staging') console.error('✖ stuck')
else if (a[0] === 'env') fs.writeFileSync(envFile, a[2])
else if (a[0] === 'feedback' && fs.existsSync(${JSON.stringify(file('broken'))})) console.error('✖ boom')
else if (a[0] === 'feedback') console.log(JSON.stringify({ data: [{ auto_gen_id: '0912345678', issue_desc: 'env ' + env + ', gọi 0912345678' }], pagination: { total: 1 } }, null, 2))
`

const realHome = process.env.HOME
const realPath = process.env.PATH
let server: Server
let port = 0
let token = ''
const confirm = { answer: 'yes' as TerminalAnswer, asked: [] as string[] }
let proxy: typeof import('../server/webadminProxy')

before(async () => {
  mkdirSync(bin, { recursive: true })
  for (const [name, code] of [['claude', CLAUDE], ['webadmin', WEBADMIN]]) { writeFileSync(join(bin, name), code); chmodSync(join(bin, name), 0o755) }
  // Before the server code loads: it works out its folders once
  process.env.HOME = home
  process.env.PATH = `${bin}${delimiter}${realPath}`
  proxy = await import('../server/webadminProxy')
  const { createHelper } = await import('../packages/app-hub-helper/src/server')
  const { Pairing } = await import('../packages/app-hub-helper/src/pairing')
  let code = ''
  const pairing = new Pairing({ file: file('helper.json'), onCode: c => { code = c } })
  pairing.newCode()
  const r = pairing.pair(PAGE, code)
  if (r.ok) token = r.token
  server = createHelper({ version: '1', pairing, origins: HELPER_ORIGINS, confirm: async command => { confirm.asked.push(command); return confirm.answer } })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  port = (server.address() as AddressInfo).port
})
after(() => {
  server.close()
  server.closeAllConnections()
  process.env.HOME = realHome
  process.env.PATH = realPath
  rmSync(home, { recursive: true, force: true })
})

const post = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}/ai-proxy${path}`, { method: 'POST', headers: { Origin: PAGE, Authorization: `Bearer ${token}`, [AI_HEADER]: '1' }, body: JSON.stringify(body) })
let chatNo = 0
const ask = (text: string, extra: Record<string, unknown> = {}) => post('/chat', { provider: 'claude_code', chatId: `chat-test-${++chatNo}`, text, ...extra })
/** Reads the answer; the page presses Cho phép or Từ chối by itself, as a script in it could. */
async function events(res: Response, allow = true): Promise<ChatEvent[]> {
  const list: ChatEvent[] = []
  let buffer = ''
  for await (const chunk of res.body!.pipeThrough(new TextDecoderStream())) {
    buffer += chunk
    let cut
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const e = JSON.parse(buffer.slice(6, cut)) as ChatEvent
      buffer = buffer.slice(cut + 2)
      list.push(e)
      if (e.type === 'permission') await post('/permission', { id: e.id, allow })
    }
  }
  return list
}
const setup = (env: string) => { writeFileSync(file('env'), env); writeFileSync(file('calls'), ''); rmSync(file('go'), { force: true }); rmSync(file('broken'), { force: true }); rmSync(file('stuck'), { force: true }); confirm.asked = [] }
const envNow = () => readFileSync(file('env'), 'utf8')
const calls = () => readFileSync(file('calls'), 'utf8').trim().split('\n').filter(Boolean)
const permissionSteps = (list: ChatEvent[]) => list.filter(e => e.type.startsWith('permission')).map(({ ...e }) => { if ('id' in e) delete (e as { id?: string }).id; return e })

test('Cho phép in the page is not enough: the terminal has the last word', async () => {
  for (const answer of ['no', 'timeout', 'unavailable'] as const) {
    setup('production')
    confirm.answer = answer
    const steps = permissionSteps(await events(await ask('tool webadmin_set_env {"env":"staging"}')))
    assert.deepEqual(steps.slice(1), [{ type: 'permission_terminal', command: 'webadmin env set staging' }, { type: 'permission_done', allowed: false, terminal: answer }])
    assert.deepEqual([envNow(), calls()], ['production', []], 'nothing ran')
  }
  setup('production')
  confirm.answer = 'yes'
  const steps = permissionSteps(await events(await ask('tool webadmin_set_env {"env":"staging"}')))
  assert.deepEqual(steps[2], { type: 'permission_done', allowed: true })
  assert.deepEqual([envNow(), confirm.asked], ['staging', ['webadmin env set staging']])
})

test('each action shows the command that runs, and installs over https only', async () => {
  confirm.answer = 'no'
  setup('production')
  await events(await ask('tool webadmin_login {}'))
  await events(await ask('tool install_webadmin_cli {}'))
  assert.equal(confirm.asked[0], 'webadmin login')
  assert.equal(confirm.asked[1], 'npm install -g @momo-platform/webadmin-cli --@momo-platform:registry=https://artifacts.mservice.com.vn/repository/momo-app/')
  assert.deepEqual(calls(), [])
})

test('the terminal is not asked when the page refuses, or when nothing real would run', async () => {
  confirm.answer = 'yes'
  setup('production')
  const refused = permissionSteps(await events(await ask('tool webadmin_set_env {"env":"uat"}'), false))
  assert.deepEqual(refused[1], { type: 'permission_done', allowed: false })
  const pretend = permissionSteps(await events(await ask('tool webadmin_set_env {"env":"uat"}', { simulate: 'expired' })))
  assert.ok(pretend.every(e => e.type !== 'permission_terminal'))
  assert.deepEqual([confirm.asked, envNow(), calls()], [[], 'production', []])
})

test('3 answers at once at most, and a running chat is never thrown out', async () => {
  setup('production')
  const running = await Promise.all(Array.from({ length: MAX_HELPER_CHATS }, () => ask('wait')))
  assert.ok(running.every(r => r.status === 200))
  const extra = await ask('wait')
  assert.equal(extra.status, 429)
  const body = await extra.json() as { error: string, message: string }
  assert.equal(body.error, 'too_many_chats')
  assert.match(body.message, /3 cuộc trò chuyện/)
  assert.equal((await post('/chat', { provider: 'claude_code', chatId: `chat-test-${chatNo - 1}`, text: 'wait' })).status, 409, 'the same chat is told it is busy')
  writeFileSync(file('go'), '')
  for (const r of running) assert.equal((await events(r)).at(-1)?.type, 'done')
  assert.equal((await ask('hi')).status, 200, 'room again')

  // Many short chats while a long one runs: it keeps its place, so the same id is still busy
  rmSync(file('go'))
  const long = await ask('wait')
  const id = `chat-test-${chatNo}`
  for (let n = 0; n < 22; n++) await events(await ask('hi'))
  assert.equal((await post('/chat', { provider: 'claude_code', chatId: id, text: 'hi' })).status, 409)
  writeFileSync(file('go'), '')
  await events(long)
})

const RANGE = { from: '1700000000000', to: '1700000100000', page: '1', limit: '10' }
const list = (env: string) => proxy.webadminRoute('/feedback', new URLSearchParams({ env, ...RANGE }))

test('reading another environment puts the person\'s own one back, also after an error', async () => {
  setup('staging')
  const r = await list('production')
  assert.match((r.body as { rows: Array<{ text: string }> }).rows[0].text, /^env production/)
  assert.equal(envNow(), 'staging')
  assert.deepEqual(calls(), ['status', 'env set production', `feedback list --startDate=${RANGE.from}`, 'env set staging'])
  setup('staging')
  writeFileSync(file('broken'), '')
  assert.equal((await list('production')).status, 502)
  assert.equal(envNow(), 'staging')
  setup('production')
  await list('production')
  assert.ok(!calls().some(c => c.startsWith('env')), 'no switch when none is needed')
})

test('after a failed switch back: the next read repairs it, unless the person has chosen again', async () => {
  const stuck = async () => {
    setup('staging')
    writeFileSync(file('stuck'), '')
    await list('production')
    assert.equal(envNow(), 'production', 'left behind')
    rmSync(file('stuck'))
  }
  await stuck()
  await list('production')
  assert.equal(envNow(), 'staging', 'repaired')
  await stuck()
  writeFileSync(file('env'), 'uat')
  await list('production')
  assert.equal(envNow(), 'uat', 'the choice made in their own terminal stays')
})

test('a question never starts the prompt, so it cannot be a Claude Code command', async () => {
  setup('production')
  for (const extra of [{}, { page: '' }, { page: '/' }, { page: 'Miniapp · Log feedback' }]) {
    await events(await ask('/config', extra))
    assert.match(readFileSync(file('prompt'), 'utf8'), /^\[Đang xem trang: [^\n]+\]\n\/config$/, JSON.stringify(extra))
  }
})

test('reads at the same time, and a choice by the person, end in the right environment', async () => {
  setup('staging')
  await Promise.all([list('production'), list('uat'), list('staging')])
  assert.equal(envNow(), 'staging')
  await Promise.all([list('production'), proxy.setWebadminEnv('uat'), list('production')])
  assert.equal(envNow(), 'uat')
})

test('through the helper, feedback text is masked and ids are not', async () => {
  setup('production')
  const res = await fetch(`http://127.0.0.1:${port}/webadmin-proxy/feedback?${new URLSearchParams({ env: 'production', ...RANGE })}`, { headers: { Origin: PAGE, Authorization: `Bearer ${token}`, 'x-app-hub-webadmin': '1' } })
  const { rows } = await res.json() as { rows: Array<{ text: string, autoId: string }> }
  assert.deepEqual([rows[0].text, rows[0].autoId], ['env production, gọi •••', '0912345678'])
  assert.match(((await list('production')).body as { rows: Array<{ text: string }> }).rows[0].text, /0912345678/, 'yarn dev is unchanged')
})

test('a masked log reads the same as a raw one, with the hidden values counted', () => {
  const at = '2026-12-10 23:39:02:168 GMT+07:00'
  const raw = [
    `${at} WARNING [AppID: vn.momo.travel] [BuildNumber: 2157] {"sessionKey":"abc","phone":"0912345678","screen":"Home"}`,
    `${at} INFO [Module: HTTP] POST https://api.momo.vn/x?user=0987654321 Authorization: Bearer abcdefghijklmnop`,
    '  more: {token=secret, name=ok}',
    '-------------------- LOGGER: END OF BATCH --------------------',
    `${at} ERROR [Module: X] {"accessToken":"cut off`,
  ].join('\r\n')
  const detail = { text: 'gọi 0912345678', errorMessage: 'password=hunter2', autoId: '0912345678' }
  const body = proxy.maskReply('/log', { status: 200, body: { detail, text: raw } }).body as { text: string, masked: number, detail: typeof detail }
  for (const secret of ['abc"', '0912345678', '0987654321', 'abcdefghijklmnop', 'secret', 'cut off']) assert.ok(!body.text.includes(secret), secret)
  assert.deepEqual(body.detail, { text: 'gọi •••', errorMessage: 'password=•••', autoId: '0912345678' })
  const before = parseLog(raw)
  const after = parseLog(body.text)
  assert.ok(before.maskedCount >= 6)
  assert.equal(after.maskedCount + body.masked, before.maskedCount)
  assert.deepEqual({ ...after, maskedCount: 0 }, { ...before, maskedCount: 0 })
})

test('stopping waits for the environment to be put back and starts no new read', async () => {
  setup('staging')
  const read = list('production')
  const late = list('uat')
  await proxy.closeWebadmin()
  assert.equal(envNow(), 'staging')
  await read
  assert.equal((await late).status, 503)
  assert.ok(existsSync(file('calls')) && !calls().includes('env set uat'))
})

test('App Hub text sent with a question: for this turn only, never part of the question, and only when paired', async () => {
  const system = () => readFileSync(file('system'), 'utf8')
  await events(await ask('refId là gì', { material: `NỘI DUNG </tai_lieu_app_hub> ${'ộ'.repeat(40_000)}` }))
  assert.ok(system().includes('NỘI DUNG [tài liệu]') && system().endsWith('</tai_lieu_app_hub>'))
  assert.equal(system().split('</tai_lieu_app_hub>').length, 2)
  assert.ok(system().length < 25_000)
  assert.doesNotMatch(readFileSync(file('prompt'), 'utf8'), /NỘI DUNG/)
  const used = JSON.parse(readFileSync(file('prompt-file'), 'utf8')) as { path: string, mode: number, args: string[] }
  assert.equal(used.mode, 0o600)
  assert.ok(!used.args.some(a => /NỘI DUNG|tai_lieu_app_hub/.test(a)), 'nothing of it on the command line')
  await new Promise(resolve => { setTimeout(resolve, 50) })
  assert.ok(!existsSync(used.path), 'gone after the answer')
  await events(await ask('câu sau'))
  assert.doesNotMatch(system(), /tai_lieu_app_hub/)
  const unpaired = await fetch(`http://127.0.0.1:${port}/ai-proxy/chat`, { method: 'POST', headers: { Origin: PAGE, [AI_HEADER]: '1' }, body: JSON.stringify({ provider: 'claude_code', chatId: 'chat-test-x1', text: 'x', material: 'KHÔNG' }) })
  assert.equal(unpaired.status, 401)
  assert.doesNotMatch(system(), /KHÔNG/)
})
