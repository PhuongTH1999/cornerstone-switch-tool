import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { spawn } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HELPER_ORIGINS, PAIR_CODE_TTL_MS, PAIR_MAX_TRIES, PAIR_MAX_TRIES_TOTAL, PAIR_TOKEN_TTL_MS, cleanPairCode, proofMessage, readBearer } from '../src/lib/helper/protocol'
import { checkAiRequest, AI_HEADER } from '../src/lib/ai/aiRules'
import { checkLocalRequest, PROXY_HEADER } from '../src/lib/webadmin/feedbackProxy'
import { keep, stopChildren } from '../server/children'
import { TerminalConfirm } from '../packages/app-hub-helper/src/confirm'
import { Pairing } from '../packages/app-hub-helper/src/pairing'
import { createHelper } from '../packages/app-hub-helper/src/server'
import { SavedConversations } from '../packages/app-hub-helper/src/conversations'
import { parseOrigin } from '../packages/app-hub-helper/src/origin'

const PAGE = HELPER_ORIGINS[0]
const OTHER_PAGE = HELPER_ORIGINS[1]
const dir = mkdtempSync(join(tmpdir(), 'app-hub-helper-'))
after(() => rmSync(dir, { recursive: true, force: true }))

let files = 0
function setup(file = join(dir, `${++files}`, 'helper.json')) {
  const clock = { now: 1_800_000_000_000 }
  const codes: string[] = []
  const pairing = new Pairing({ file, now: () => clock.now, onCode: c => { codes.push(c) } })
  const code = () => codes[codes.length - 1]
  const wrong = () => (code() === '000000' ? '000001' : '000000')
  return { file, clock, codes, pairing, code, wrong }
}
function pairOk(s: ReturnType<typeof setup>, origin = PAGE): string {
  s.pairing.newCode()
  const r = s.pairing.pair(origin, s.code())
  assert.ok(r.ok)
  return r.ok ? r.token : ''
}
const errorOf = (r: ReturnType<Pairing['pair']>) => (r.ok ? 'ok' : r.error)

/* ---------- pairing ---------- */

test('a code works once, with or without spaces', () => {
  const s = setup()
  s.pairing.newCode()
  const code = s.code()
  assert.match(code, /^\d{6}$/)
  assert.equal(s.pairing.pair(PAGE, `${code.slice(0, 3)} ${code.slice(3)}`).ok, true)
  assert.equal(errorOf(s.pairing.pair(PAGE, code)), 'code_expired')
  assert.equal(s.codes.length, 2, 'a try without a live code shows a new one')
  assert.equal(cleanPairCode('12345'), null)
  assert.equal(cleanPairCode(123456), null)
})

test('a code expires after 5 minutes and a new one is shown', () => {
  const s = setup()
  s.pairing.newCode()
  const code = s.code()
  s.clock.now += PAIR_CODE_TTL_MS
  assert.equal(errorOf(s.pairing.pair(PAGE, code)), 'code_expired')
  assert.equal(s.codes.length, 2)
  assert.equal(s.pairing.pair(PAGE, s.code()).ok, true)
})

test('a new code replaces the old one', () => {
  const s = setup()
  s.pairing.newCode()
  const old = s.code()
  do s.pairing.newCode(); while (s.code() === old)
  assert.equal(errorOf(s.pairing.pair(PAGE, old)), 'bad_code')
})

test('wrong tries burn the code, then close pairing', () => {
  const s = setup()
  s.pairing.newCode()
  for (let n = 1; n <= PAIR_MAX_TRIES_TOTAL; n++) {
    const burns = n % PAIR_MAX_TRIES === 0
    assert.equal(errorOf(s.pairing.pair(PAGE, s.wrong())), burns ? 'too_many_tries' : 'bad_code', `try ${n}`)
    if (burns && n < PAIR_MAX_TRIES_TOTAL) assert.equal(s.codes.length, 1 + n / PAIR_MAX_TRIES, 'a new code is shown')
  }
  const shown = s.codes.length
  assert.equal(errorOf(s.pairing.pair(PAGE, s.code())), 'too_many_tries', 'even the right code')
  assert.equal(s.pairing.newCode(), false)
  assert.equal(s.codes.length, shown)
})

test('waiting for a new code does not give the tries back; pairing does', () => {
  const s = setup()
  s.pairing.newCode()
  const guess = (times: number) => { for (let n = 0; n < times; n++) s.pairing.pair(PAGE, s.wrong()) }
  // 4 wrong tries on each code, then let it expire, or ask for another with Enter
  for (let round = 0; round < 3; round++) {
    guess(PAIR_MAX_TRIES - 1)
    if (round % 2) s.pairing.newCode()
    else { s.clock.now += PAIR_CODE_TTL_MS; assert.equal(errorOf(s.pairing.pair(PAGE, s.code())), 'code_expired') }
  }
  guess(2)
  assert.equal(errorOf(s.pairing.pair(PAGE, s.wrong())), 'too_many_tries', 'the 15th')
  assert.equal(s.pairing.newCode(), false)

  const t = setup()
  t.pairing.newCode()
  for (let n = 0; n < 4; n++) t.pairing.pair(PAGE, t.wrong())
  assert.equal(t.pairing.pair(PAGE, t.code()).ok, true)
  for (let n = 0; n < PAIR_MAX_TRIES_TOTAL - 1; n++) { if (n % 4 === 0) t.pairing.newCode(); t.pairing.pair(PAGE, t.wrong()) }
  assert.equal(t.pairing.newCode(), true, '14 since the last pairing')
})

test('a token belongs to one page and ends after 30 days', () => {
  const s = setup()
  const token = pairOk(s)
  assert.equal(Buffer.from(token, 'base64url').length, 32)
  assert.equal(s.pairing.check(PAGE, token), true)
  assert.equal(s.pairing.check(OTHER_PAGE, token), false)
  assert.equal(s.pairing.check(PAGE, `${token}x`), false)
  assert.equal(s.pairing.check(PAGE, ''), false)
  s.clock.now += PAIR_TOKEN_TTL_MS - 1
  assert.equal(s.pairing.check(PAGE, token), true)
  s.clock.now += 1
  assert.equal(s.pairing.check(PAGE, token), false)
  assert.deepEqual(s.pairing.origins(), [])
})

test('only a hash is saved, for this user alone, and it survives a restart', () => {
  const s = setup()
  const token = pairOk(s)
  const saved = readFileSync(s.file, 'utf8')
  assert.ok(!saved.includes(token) && !saved.includes(s.code()))
  assert.equal(statSync(s.file).mode & 0o777, 0o600)
  const again = setup(s.file)
  assert.equal(again.pairing.check(PAGE, token), true)
  assert.deepEqual(again.pairing.origins(), [PAGE])
  chmodSync(s.file, 0o644)
  pairOk(again)
  assert.equal(statSync(s.file).mode & 0o777, 0o600, 'a loosened file is tightened on the next save')
})

test('a broken file means pairing again, not a crash', () => {
  const s = setup()
  pairOk(s)
  writeFileSync(s.file, '{"pairings":[{"id":"a","origin":"x","hash":"short","expiresAt":9e15},null]}')
  assert.deepEqual(setup(s.file).pairing.origins(), [])
  writeFileSync(s.file, 'not json')
  assert.deepEqual(setup(s.file).pairing.origins(), [])
})

test('revoke ends one token, also after a restart', () => {
  const s = setup()
  const a = pairOk(s)
  const b = pairOk(s)
  s.pairing.revoke(OTHER_PAGE, a)
  assert.equal(s.pairing.check(PAGE, a), true, 'another page cannot revoke it')
  s.pairing.revoke(PAGE, a)
  const again = setup(s.file).pairing
  for (const p of [s.pairing, again]) assert.deepEqual([p.check(PAGE, a), p.check(PAGE, b)], [false, true])
})

test('--origin takes one exact address', () => {
  assert.equal(parseOrigin('http://localhost:5199'), 'http://localhost:5199')
  assert.equal(parseOrigin('https://preview.example/'), 'https://preview.example')
  for (const bad of ['*', 'https://*.vercel.app', 'https://a.example/path', 'https://u:p@a.example', 'localhost:5199', 'file:///x', 'null', '']) assert.equal(parseOrigin(bad), null, bad)
})

test('readBearer reads only a Bearer token', () => {
  assert.equal(readBearer('Bearer abc'), 'abc')
  for (const bad of [undefined, '', 'Basic abc', 'Bearer ', 'Bearer a b']) assert.equal(readBearer(bad), '')
})

test('a chat finds its Claude Code conversation again after a restart', () => {
  const file = join(dir, 'chats', 'helper-chats.json')
  const a = new SavedConversations(file)
  assert.equal(a.get('chat-0001'), null)
  a.set('chat-0001', 'session-1')
  a.set('chat-0002', 'session-2')
  a.set('chat-0002', null)
  a.set('chat-0003', '--settings')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  const b = new SavedConversations(file)
  assert.deepEqual(['chat-0001', 'chat-0002', 'chat-0003'].map(c => b.get(c)), ['session-1', null, null])
  for (let n = 0; n < 60; n++) b.set(`many-${1000 + n}`, 'session-x')
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).chats.length, 50)
  // The value ends up on a command line: one that looks like an option is dropped
  writeFileSync(file, '{"chats":[{"chat":"chat-0001","session":"--mcp-config"},null]}')
  assert.equal(new SavedConversations(file).get('chat-0001'), null)
})

/* ---------- yarn dev keeps its own rule ---------- */

test('yarn dev refuses the deployed pages; the helper list refuses local ones', () => {
  const ai = { host: 'localhost:5173', [AI_HEADER]: '1' }
  const wa = { host: 'localhost:5173', [PROXY_HEADER]: '1' }
  const pages = new Set(HELPER_ORIGINS)
  assert.equal(checkAiRequest('POST', { ...ai, origin: PAGE })?.error, 'origin_not_allowed')
  assert.equal(checkLocalRequest('GET', { ...wa, origin: PAGE })?.error, 'origin_not_allowed')
  assert.equal(checkAiRequest('POST', { ...ai, origin: PAGE }, pages), null)
  assert.equal(checkLocalRequest('GET', { ...wa, origin: PAGE }, pages), null)
  for (const origin of ['http://localhost:5173', 'null', '']) {
    assert.equal(checkAiRequest('POST', { ...ai, origin }, pages)?.error, 'origin_not_allowed')
    assert.equal(checkLocalRequest('GET', { ...wa, origin }, pages)?.error, 'origin_not_allowed')
  }
})

/* ---------- over HTTP ---------- */

interface Answer { status: number, headers: Record<string, string | string[] | undefined>, body: any }
async function withHelper(run: (call: (method: string, path: string, headers?: Record<string, string>, body?: unknown) => Promise<Answer>, s: ReturnType<typeof setup>, port: number) => Promise<void>): Promise<void> {
  const s = setup()
  const server = createHelper({ version: '9.9.9', pairing: s.pairing, origins: HELPER_ORIGINS })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address() as AddressInfo
  const call = (method: string, path: string, headers: Record<string, string> = {}, body?: unknown) => new Promise<Answer>((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, res => {
      let text = ''
      res.setEncoding('utf8').on('data', c => { text += c }).on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text ? JSON.parse(text) : null }))
    })
    req.on('error', reject)
    req.end(body === undefined ? undefined : JSON.stringify(body))
  })
  try { await run(call, s, port) } finally { server.close(); server.closeAllConnections() }
}
const corsHeaders = (a: Answer) => Object.keys(a.headers).filter(h => h.startsWith('access-control-'))

const NONCE = Buffer.alloc(32, 7).toString('base64url')
/** What the page does, with the same crypto the browser has. */
async function proofOf(token: string, origin: string, id: string, nonce: string): Promise<string> {
  const { subtle } = webcrypto
  const bytes = (t: string) => new TextEncoder().encode(t)
  const key = await subtle.importKey('raw', await subtle.digest('SHA-256', bytes(token)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return Buffer.from(await subtle.sign('HMAC', key, bytes(proofMessage(origin, id, nonce)))).toString('hex')
}

test('status: open to App Hub pages, and proves it is the helper this page paired with', () => withHelper(async (call, s) => {
  const first = await call('GET', '/helper/status', { origin: PAGE })
  assert.deepEqual([first.status, first.body], [200, { app: 'app-hub-helper', version: '9.9.9', protocol: 1, paired: false }])
  assert.equal(first.headers['access-control-allow-origin'], PAGE)
  assert.equal(first.headers.vary, 'Origin')
  s.pairing.newCode()
  const { id, token } = (await call('POST', '/helper/pair', { origin: PAGE }, { code: s.code() })).body
  const ask = async (origin: string, query: string) => (await call('GET', `/helper/status?${query}`, { origin })).body
  const good = await ask(PAGE, `id=${id}&nonce=${NONCE}`)
  assert.equal(good.paired, true)
  assert.equal(good.proof, await proofOf(token, PAGE, id, NONCE))
  const other = Buffer.alloc(32, 8).toString('base64url')
  assert.notEqual((await ask(PAGE, `id=${id}&nonce=${other}`)).proof, good.proof, 'an old answer is no use')
  for (const [origin, query] of [[OTHER_PAGE, `id=${id}&nonce=${NONCE}`], [PAGE, `id=nope&nonce=${NONCE}`], [PAGE, `id=${id}`], [PAGE, `id=${id}&nonce=short`], [PAGE, `id=&nonce=${NONCE}`]]) {
    const a = await ask(origin, query)
    assert.deepEqual([a.paired, 'proof' in a], [false, false], query)
  }
  // A token sent here anyway changes nothing
  assert.equal((await call('GET', '/helper/status', { origin: PAGE, authorization: `Bearer ${token}` })).body.paired, false)
  const saved = readFileSync(s.file, 'utf8')
  assert.ok(saved.includes(id) && !saved.includes(token))
  s.clock.now += PAIR_TOKEN_TTL_MS
  assert.equal((await ask(PAGE, `id=${id}&nonce=${NONCE}`)).paired, false)
}))

test('other pages are refused without CORS headers, preflight included', () => withHelper(async (call, s) => {
  const authorization = `Bearer ${pairOk(s)}`
  for (const origin of ['https://evil.example', `${PAGE}.evil.example`, `${PAGE}:444`, PAGE.replace('https', 'http'), PAGE.toUpperCase(), `${PAGE}/`, 'http://localhost:5173', 'null', '']) {
    for (const [method, path] of [['GET', '/helper/status'], ['OPTIONS', '/helper/pair'], ['POST', '/helper/pair'], ['GET', '/webadmin-proxy/status'], ['GET', '/ai-proxy/status']]) {
      const a = await call(method, path, { origin, authorization, [AI_HEADER]: '1', [PROXY_HEADER]: '1', 'access-control-request-private-network': 'true' })
      assert.deepEqual([a.status, a.body.error, corsHeaders(a)], [403, 'origin_not_allowed', []], `${method} ${path} ${origin}`)
    }
  }
  const none = await call('GET', '/helper/status')
  assert.deepEqual([none.status, corsHeaders(none)], [403, []])
}))

test('a foreign Host is refused before anything else', () => withHelper(async (call, _s, port) => {
  for (const host of [`evil.example:${port}`, 'evil.example', '127.0.0.1', `127.0.0.1:${port + 1}`, `localhost:${port}`, `x.localhost:${port}`]) {
    for (const path of ['/helper/status', '/ai-proxy/mcp']) {
      const a = await call('GET', path, { host, origin: PAGE })
      assert.deepEqual([a.status, a.body.error, corsHeaders(a)], [403, 'not_local', []], host)
    }
  }
}))

test('preflight: what App Hub pages may send', () => withHelper(async call => {
  const a = await call('OPTIONS', '/ai-proxy/chat', { origin: PAGE, 'access-control-request-method': 'POST', 'access-control-request-private-network': 'true' })
  assert.equal(a.status, 204)
  assert.equal(a.headers['access-control-allow-origin'], PAGE)
  assert.equal(a.headers['access-control-allow-private-network'], 'true')
  assert.equal(a.headers['access-control-allow-credentials'], undefined)
  const allowed = String(a.headers['access-control-allow-headers']).split(', ')
  for (const h of ['authorization', 'content-type', AI_HEADER, PROXY_HEADER]) assert.ok(allowed.includes(h), h)
  assert.equal((await call('OPTIONS', '/ai-proxy/chat', { origin: PAGE })).headers['access-control-allow-private-network'], undefined)
}))

test('pair, use, unpair', () => withHelper(async (call, s) => {
  s.pairing.newCode()
  const bad = await call('POST', '/helper/pair', { origin: PAGE }, { code: s.wrong() })
  assert.deepEqual([bad.status, bad.body.success, bad.body.error], [400, false, 'bad_code'])
  assert.equal((await call('POST', '/helper/pair', { origin: PAGE }, 'x'.repeat(2000))).body.error, 'bad_request')
  const good = await call('POST', '/helper/pair', { origin: PAGE }, { code: s.code() })
  assert.equal(good.status, 200)
  const authorization = `Bearer ${good.body.token}`
  assert.equal((await call('GET', '/nothing', { origin: PAGE, authorization })).status, 404)
  assert.equal((await call('POST', '/helper/unpair', { origin: OTHER_PAGE, authorization })).body.error, 'not_paired')
  assert.equal((await call('POST', '/helper/unpair', { origin: PAGE, authorization })).status, 200)
  assert.equal((await call('GET', '/nothing', { origin: PAGE, authorization })).body.error, 'not_paired')
}))

test('without a working token nothing runs', () => withHelper(async (call, s) => {
  const ours = pairOk(s)
  for (const authorization of ['', 'Bearer nope', `Basic ${ours}`, `Bearer ${ours.slice(1)}`]) {
    for (const [method, path] of [['GET', '/webadmin-proxy/status'], ['GET', '/ai-proxy/status'], ['POST', '/ai-proxy/chat'], ['POST', '/ai-proxy/permission'], ['POST', '/helper/unpair']]) {
      const a = await call(method, path, { origin: PAGE, authorization, [AI_HEADER]: '1', [PROXY_HEADER]: '1' }, method === 'POST' ? {} : undefined)
      assert.deepEqual([a.status, a.body.error], [401, 'not_paired'], `${method} ${path}`)
      assert.equal(a.headers['access-control-allow-origin'], PAGE, 'the page can read why')
    }
  }
}))

test('the App Hub headers are still needed with a token', () => withHelper(async (call, s) => {
  const authorization = `Bearer ${pairOk(s)}`
  for (const path of ['/webadmin-proxy/status', '/ai-proxy/status']) assert.equal((await call('GET', path, { origin: PAGE, authorization })).body.error, 'missing_header')
}))

test('API keys and other AIs are refused, whatever the path looks like', () => withHelper(async (call, s) => {
  const headers = { origin: PAGE, authorization: `Bearer ${pairOk(s)}`, [AI_HEADER]: '1' }
  for (const path of ['/ai-proxy/key', '/ai-proxy/key/', '/ai-proxy/x/../key', '/ai-proxy/key?provider=gemini']) {
    for (const method of ['POST', 'DELETE', 'GET']) {
      const a = await call(method, path, headers, method === 'POST' ? { provider: 'claude', key: 'x' } : undefined)
      assert.deepEqual([a.status, a.body.error], [403, 'not_in_helper'], `${method} ${path}`)
    }
  }
  for (const provider of ['claude', 'gemini', 'minimax', undefined, 'other']) {
    const a = await call('POST', '/ai-proxy/chat', headers, { provider, chatId: 'abcdefgh-1', text: 'hi' })
    assert.deepEqual([a.status, a.body.error], [403, 'not_in_helper'], String(provider))
  }
}))

test('the tool route is for Claude Code only: never a page, and only with its own pass', () => withHelper(async (call, s) => {
  const authorization = `Bearer ${pairOk(s)}`
  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' }
  for (const path of ['/ai-proxy/mcp', '/ai-proxy/mcp/', '/ai-proxy/x/../mcp', '/ai-proxy//x/mcp']) {
    const page = await call('POST', path, { origin: PAGE, authorization, [AI_HEADER]: '1' }, ping)
    assert.ok(page.status === 403 || page.status === 404, path)
    assert.equal((await call('POST', path, { origin: 'https://evil.example', authorization, [AI_HEADER]: '1' }, ping)).status, 403)
  }
  const pairingToken = await call('POST', '/ai-proxy/mcp', { authorization, [AI_HEADER]: '1' }, ping)
  assert.deepEqual([pairingToken.status, pairingToken.body.error], [401, 'not_running'])
  assert.equal((await call('POST', '/ai-proxy/mcp', { authorization }, ping)).body.error, 'missing_header')
}))

/* ---------- y in the terminal ---------- */

test('only y runs the command; Enter, other words, silence and a closed page do not', async () => {
  const said: string[] = []
  const c = new TerminalConfirm({ canAsk: true, say: t => { said.push(t) }, timeoutMs: 40, settleMs: 0 })
  const live = new AbortController().signal
  const answer = async (line: string) => { const p = c.ask('webadmin login', live); await Promise.resolve(); assert.equal(c.typed(line), true); return p }
  for (const line of ['y', 'Y', ' yes ']) assert.equal(await answer(line), 'yes', line)
  for (const line of ['', 'n', 'có', 'yy', 'y webadmin']) assert.equal(await answer(line), 'no', line)
  assert.ok(said[0].includes('webadmin login'), 'the exact command is shown')
  assert.equal(await c.ask('x', live), 'timeout')
  assert.equal(c.typed(''), false, 'nothing is asked: Enter means a new code again')
  const page = new AbortController()
  const gone = c.ask('x', page.signal)
  await Promise.resolve()
  page.abort()
  assert.equal(await gone, 'no')
  assert.equal(await c.ask('x', page.signal), 'no')
  assert.equal(await new TerminalConfirm({ canAsk: false, say: () => assert.fail('asked') }).ask('x', live), 'unavailable')
})

test('keys pressed as a question appears do not answer it', async () => {
  const c = new TerminalConfirm({ canAsk: true, say: () => undefined, settleMs: 60 })
  const answer = c.ask('webadmin login', new AbortController().signal)
  await Promise.resolve()
  assert.equal(c.typed('y'), true, 'and it means nothing else either')
  assert.equal(await Promise.race([answer, new Promise(resolve => { setTimeout(() => resolve('still asking'), 80) })]), 'still asking')
  c.typed('y')
  assert.equal(await answer, 'yes')
})

test('two questions wait for two answers', async () => {
  const said: string[] = []
  const c = new TerminalConfirm({ canAsk: true, say: t => { said.push(t) }, settleMs: 0 })
  const live = new AbortController().signal
  const a = c.ask('first', live)
  const b = c.ask('second', live)
  await Promise.resolve()
  assert.ok(c.typed('y'))
  assert.equal(c.typed('y'), false, 'the second one is not on screen yet')
  assert.equal(await a, 'yes')
  await new Promise(resolve => { setImmediate(resolve) })
  assert.ok(said[said.length - 1].includes('second'))
  assert.ok(c.typed(''))
  assert.equal(await b, 'no')
})

/* ---------- stopping ---------- */

test('stopChildren ends commands, also one that ignores the polite request', async () => {
  const start = (code: string) => keep(spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'ignore'] }))
  const polite = start('console.log(1);setInterval(()=>{},1000)')
  const stubborn = start('process.on("SIGTERM",()=>{});console.log(1);setInterval(()=>{},1000)')
  await Promise.all([polite, stubborn].map(c => new Promise(resolve => { c.stdout!.once('data', resolve) })))
  await stopChildren(200)
  assert.equal(polite.signalCode, 'SIGTERM')
  assert.equal(stubborn.signalCode, 'SIGKILL')
  await stopChildren()
})
