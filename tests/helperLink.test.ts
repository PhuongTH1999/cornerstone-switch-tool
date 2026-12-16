import { afterEach, beforeEach, test } from 'node:test'
import { registerHooks } from 'node:module'
import { createHash, createHmac } from 'node:crypto'
import assert from 'node:assert/strict'
import { checkHelper, checkProof, helperLost, helperState, linkFromStatus, loopbackPermission, pairHelper, proxyFetch, readPairing, resetHelper, unpairHelper, HelperLinkError } from '../src/lib/helper/link'
import { HELPER_BASE, HELPER_UPDATE_COMMAND, NONCE_RE, proofMessage } from '../src/lib/helper/protocol'
import { linkText } from '../src/lib/helper/text'
import type { AiError } from '../src/lib/ai/client'
import { WebadminError, fetchStats, fetchStatus } from '../src/lib/webadmin/client'
import type { ChatEvent } from '../src/lib/ai/aiRules'

// src/config/api.ts reads Vite's import.meta.env, which only exists in a Vite build
registerHooks({ resolve: (name, context, next) => (name.endsWith('/config/api') ? { url: 'data:text/javascript,export default "/api"', shortCircuit: true } : next(name, context)) })
const { fetchAiStatus, fetchTeamStatus, readAiStatus, streamChat } = await import('../src/lib/ai/client')

type Call = { url: string, method: string, headers: Record<string, string>, mode?: string }
type Reply = Response | Error | ((url: string) => Response)

const HUB_TOKEN = 'hub-session-secret'
const TOKEN = 'helper-token-1'
const ID = 'pairing-1'
const KEY = 'appHub.helper.pairing'
const PAIRED = JSON.stringify({ id: ID, token: TOKEN })
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const page = (status = 200) => new Response('<!doctype html>', { status, headers: { 'Content-Type': 'text/html' } })
/** The helper's status answer. It proves itself with `token`; another program would not know it. */
const helperStatus = (over: object = {}, token = TOKEN) => (url: string) => {
  const q = new URL(url).searchParams
  const proof = createHmac('sha256', createHash('sha256').update(token).digest()).update(proofMessage(location.origin, q.get('id') ?? '', q.get('nonce') ?? '')).digest('hex')
  return json({ app: 'app-hub-helper', version: '0.1.0', protocol: 1, paired: true, proof, ...over })
}
const down = () => new TypeError('Failed to fetch')

let calls: Call[] = []
let store: Map<string, string>
const real = { fetch: globalThis.fetch, navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator') }

/** A page at `host`; permission: what the browser says for each name it knows. routes: the answer for each address. */
function open(host: string, permission: Record<string, PermissionState>, routes: Record<string, Reply>) {
  const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  define('location', { host, origin: `https://${host}` })
  define('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) })
  define('navigator', { permissions: { query: async ({ name }: { name: string }) => { if (!(name in permission)) throw new TypeError('unknown name'); return { state: permission[name] } } } })
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, method: init.method ?? 'GET', headers: { ...init.headers as Record<string, string> }, mode: init.mode })
    if (init.mode === 'no-cors' && !(`no-cors ${url}` in routes)) throw down()
    const reply = routes[init.mode === 'no-cors' ? `no-cors ${url}` : url] ?? routes[url.split('?')[0]] ?? down()
    if (reply instanceof Error) throw reply
    return typeof reply === 'function' ? reply(url) : reply.clone()
  }) as typeof fetch
  resetHelper()
}
const WEB = 'momo-app-hub.vercel.app'
const toHelper = () => calls.filter(c => c.url.startsWith(HELPER_BASE))

beforeEach(() => { calls = []; store = new Map([['hub_session_token', HUB_TOKEN]]) })
afterEach(() => {
  globalThis.fetch = real.fetch
  for (const name of ['location', 'localStorage']) Reflect.deleteProperty(globalThis, name)
  if (real.navigator) Object.defineProperty(globalThis, 'navigator', real.navigator)
})

test('yarn dev: calls stay on the same address, without the helper and its token', async () => {
  store.set(KEY, PAIRED)
  open('localhost:5173', {}, { '/ai-proxy/status': json({ success: true, providers: {}, claudeCode: {} }) })
  await fetchAiStatus()
  assert.deepEqual(calls.map(c => c.url), ['/ai-proxy/status'])
  assert.equal(calls[0].headers.Authorization, undefined)
  assert.equal(calls[0].headers['x-app-hub-ai'], '1')
  assert.equal(helperState().web, false)
})

test('yarn dev that stops later is not replaced by the helper', async () => {
  store.set(KEY, PAIRED)
  open('localhost:5173', {}, { '/ai-proxy/status': json({ providers: {}, claudeCode: {} }) })
  await fetchAiStatus()
  globalThis.fetch = (async (url: string) => { calls.push({ url, method: 'GET', headers: {} }); throw down() }) as typeof fetch
  await assert.rejects(fetchAiStatus(), (e: AiError) => e.code === 'network')
  assert.equal(toHelper().length, 0)
})

test('yarn dev: a broken answer from the proxy is an error to show, not a missing helper', async () => {
  const routes: Record<string, Reply> = { '/webadmin-proxy/status': json({ installed: true }) }
  open('localhost:5173', {}, routes)
  assert.ok(await fetchStatus())
  routes['/webadmin-proxy/status'] = page()
  await assert.rejects(fetchStatus(), (e: WebadminError) => e.code === 'bad_answer')
  assert.equal(helperState().web, false)
})

test('a web page served on localhost: index.html or a 404 page means no local proxy, then the helper', async () => {
  for (const status of [200, 404]) {
    calls = []
    store.set(KEY, PAIRED)
    open('localhost:4179', {}, { '/ai-proxy/status': page(status), [`${HELPER_BASE}/helper/status`]: helperStatus(), [`${HELPER_BASE}/ai-proxy/status`]: json({ providers: {}, claudeCode: {} }) })
    await fetchAiStatus()
    assert.deepEqual(calls.map(c => c.url.split('?')[0]), ['/ai-proxy/status', `${HELPER_BASE}/helper/status`, `${HELPER_BASE}/ai-proxy/status`])
    assert.equal(helperState().web, true)
  }
})

test('web, not paired: nothing is called, whatever the browser allows', async () => {
  for (const permission of [{}, { 'loopback-network': 'granted' as const }, { 'loopback-network': 'prompt' as const }]) {
    open(WEB, permission, { [`${HELPER_BASE}/helper/status`]: helperStatus({ paired: false }) })
    await assert.rejects(fetchAiStatus(), (e: AiError) => e.code === 'unavailable')
    assert.equal(await fetchStatus(), null)
    assert.equal(calls.length, 0)
  }
})

test('web, paired: no call without a click while the browser would ask or is blocking', async () => {
  store.set(KEY, PAIRED)
  for (const [permission, link] of [['prompt', 'ask'], ['denied', 'blocked']] as const) {
    open(WEB, { 'loopback-network': permission }, { [`${HELPER_BASE}/helper/status`]: helperStatus() })
    await assert.rejects(fetchAiStatus(), (e: AiError) => e.code === `helper_${link}`)
    assert.equal(helperState().link, link)
    assert.equal(calls.length, 0)
  }
  // The click may make the browser ask
  open(WEB, { 'loopback-network': 'prompt' }, { [`${HELPER_BASE}/helper/status`]: helperStatus() })
  assert.equal(await checkHelper({ click: true }), 'ready')
})

test('web, paired and allowed: the helper gets its own token, never the App Hub session', async () => {
  store.set(KEY, PAIRED)
  open(WEB, { 'loopback-network': 'granted' }, {
    [`${HELPER_BASE}/helper/status`]: helperStatus(),
    [`${HELPER_BASE}/webadmin-proxy/stats?env=production&from=1&to=2`]: json({ total: 3 }),
    '/team-ai': json({ allowed: true, providers: [] }),
  })
  assert.equal((await fetchStats('production', 1, 2)).total, 3)
  await fetchTeamStatus()
  assert.equal(toHelper().length, 2)
  for (const c of toHelper()) assert.ok(!JSON.stringify(c).includes(HUB_TOKEN))
  assert.ok(!JSON.stringify(toHelper()[0]).includes(TOKEN), 'the question who is there never carries the token')
  assert.equal(toHelper()[1].headers.Authorization, `Bearer ${TOKEN}`)
  assert.equal(toHelper()[1].headers['x-app-hub-webadmin'], '1')
  const team = calls.find(c => c.url === '/team-ai')!
  assert.equal(team.headers.Authorization, `Bearer ${HUB_TOKEN}`)
  assert.ok(!JSON.stringify(team).includes(TOKEN))
})

test('loopbackPermission: both names, unknown names, and a page already on this machine', async () => {
  open(WEB, { 'loopback-network': 'granted', 'local-network-access': 'denied' }, {})
  assert.equal(await loopbackPermission(), 'granted')
  open(WEB, { 'local-network-access': 'prompt' }, {})
  assert.equal(await loopbackPermission(), 'prompt')
  open(WEB, {}, {})
  assert.equal(await loopbackPermission(), 'unknown')
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true })
  assert.equal(await loopbackPermission(), 'unknown')
  open('127.0.0.1:4179', { 'loopback-network': 'denied' }, {})
  assert.equal(await loopbackPermission(), 'not_needed')
})

test('no answer: off, blocked, refused, or both causes when the browser does not say', async () => {
  const click = async (permission: Record<string, PermissionState>, routes: Record<string, Reply> = {}) => { open(WEB, permission, routes); return checkHelper({ click: true }) }
  assert.equal(await click({ 'loopback-network': 'granted' }), 'off')
  assert.equal(helperState().link, 'none') // never paired: only the dialog says it
  assert.equal(await click({ 'loopback-network': 'denied' }), 'blocked')
  assert.equal(calls.filter(c => c.mode !== 'no-cors').length, 1) // denied: not even tried
  assert.equal(await click({ 'loopback-network': 'prompt' }), 'off_or_blocked')
  assert.equal(await click({}), 'off_or_blocked')
  assert.equal(await click({ 'loopback-network': 'granted' }, { [`no-cors ${HELPER_BASE}/helper/status`]: json({}) }), 'refused')
})

test('linkFromStatus: another program, old versions on either side, the code, a refused pairing, no proof', () => {
  const s = { app: 'app-hub-helper' as const, version: '1', protocol: 1, paired: false }
  assert.equal(linkFromStatus(null, false, false), 'refused')
  assert.equal(linkFromStatus({ protocol: 1 }, false, false), 'refused')
  assert.equal(linkFromStatus({ ...s, protocol: 0, paired: true }, true, true), 'old_helper')
  assert.equal(linkFromStatus({ ...s, protocol: 2, paired: true }, true, true), 'old_page')
  assert.equal(linkFromStatus(s, false, false), 'code')
  assert.equal(linkFromStatus(s, true, false), 'revoked')
  assert.equal(linkFromStatus({ ...s, paired: true }, true, true), 'ready')
  assert.equal(linkFromStatus({ ...s, paired: true }, true, false), 'refused')
})

test('checkProof: only the right token, page, id and nonce', async () => {
  const nonce = 'n'.repeat(43)
  const proof = createHmac('sha256', createHash('sha256').update(TOKEN).digest()).update(proofMessage('https://a.b', ID, nonce)).digest('hex')
  const pairing = { id: ID, token: TOKEN }
  assert.equal(await checkProof(pairing, 'https://a.b', nonce, proof), true)
  assert.equal(await checkProof({ ...pairing, token: 'other' }, 'https://a.b', nonce, proof), false)
  assert.equal(await checkProof({ ...pairing, id: 'other' }, 'https://a.b', nonce, proof), false)
  assert.equal(await checkProof(pairing, 'https://a.c', nonce, proof), false)
  assert.equal(await checkProof(pairing, 'https://a.b', 'm'.repeat(43), proof), false)
  for (const bad of [undefined, '', proof.slice(2), proof.toUpperCase(), 'z'.repeat(64), 1]) assert.equal(await checkProof(pairing, 'https://a.b', nonce, bad), false)
})

test('another program on the port says it is paired: it gets no token and no chat, and the pairing is kept', async () => {
  open(WEB, {}, {})
  const recorded = helperStatus()(`${HELPER_BASE}/helper/status?id=${ID}&nonce=${'o'.repeat(43)}`)
  const oldProof = (await recorded.json() as { proof: string }).proof
  for (const [why, status] of [['wrong token', helperStatus({}, 'guess')], ['no proof', helperStatus({ proof: undefined })], ['a recorded proof', helperStatus({ proof: oldProof })]] as const) {
    calls = []
    store.set(KEY, PAIRED)
    open(WEB, { 'loopback-network': 'granted' }, { [`${HELPER_BASE}/helper/status`]: status, [`${HELPER_BASE}/ai-proxy/chat`]: json({}), [`${HELPER_BASE}/helper/unpair`]: json({}) })
    await assert.rejects(streamChat('claude_code', 'chat-12345', 'bí mật', false, null, '', () => undefined, new AbortController().signal), (e: AiError) => e.code === 'helper_refused', why)
    assert.deepEqual(readPairing(), { id: ID, token: TOKEN })
    await unpairHelper()
    assert.ok(toHelper().length >= 2 && toHelper().every(c => c.url.includes('/helper/status')), why)
    assert.ok(!JSON.stringify(calls).includes(TOKEN), why)
    assert.equal(readPairing(), null)
  }
})

test('paired:false without proof never removes the pairing: only a new one or the person does', async () => {
  const kept = { id: ID, token: TOKEN }
  store.set(KEY, PAIRED)
  const routes: Record<string, Reply> = { [`${HELPER_BASE}/helper/status`]: helperStatus({ paired: false, proof: undefined }), [`${HELPER_BASE}/helper/pair`]: json({ success: false, error: 'bad_code', message: 'x' }, 400) }
  open(WEB, { 'loopback-network': 'granted' }, routes)
  assert.equal(await checkHelper(), 'revoked')
  assert.equal(await checkHelper({ click: true }), 'revoked')
  assert.equal(await fetchStatus(), null)
  assert.equal((await pairHelper('111111')).ok, false)
  assert.deepEqual([readPairing(), helperState().link], [kept, 'revoked'])
  assert.ok(!JSON.stringify(calls).includes(TOKEN))
  assert.equal(helperState().epoch, 1) // pages are told once, not on every check
  // The real helper is back: no new code needed
  routes[`${HELPER_BASE}/helper/status`] = helperStatus()
  assert.equal(await checkHelper({ click: true }), 'ready')
  assert.deepEqual(readPairing(), kept)
  // A new pairing takes its place
  routes[`${HELPER_BASE}/helper/pair`] = json({ id: 'pairing-2', token: 'token-2' })
  assert.deepEqual(await pairHelper('482913'), { ok: true })
  assert.deepEqual(readPairing(), { id: 'pairing-2', token: 'token-2' })
  await unpairHelper()
  assert.equal(readPairing(), null)
})

test('each check has a new nonce', async () => {
  store.set(KEY, PAIRED)
  open(WEB, { 'loopback-network': 'granted' }, { [`${HELPER_BASE}/helper/status`]: helperStatus() })
  await checkHelper(); await checkHelper()
  const asked = toHelper().map(c => new URL(c.url).searchParams)
  assert.ok(asked.every(q => q.get('id') === ID && NONCE_RE.test(q.get('nonce')!)))
  assert.notEqual(asked[0].get('nonce'), asked[1].get('nonce'))
})

test('after a failed call, or once the proof is old, the helper proves itself again before the token goes out', async () => {
  const url = `${HELPER_BASE}/webadmin-proxy/status`
  store.set(KEY, PAIRED)
  const routes: Record<string, Reply> = { [`${HELPER_BASE}/helper/status`]: helperStatus(), [url]: json({ installed: true }) }
  open(WEB, { 'loopback-network': 'granted' }, routes)
  const asked = () => toHelper().map(c => c.url.split('?')[0].replace(HELPER_BASE, ''))
  await fetchStatus(); await fetchStatus()
  assert.deepEqual(asked(), ['/helper/status', '/webadmin-proxy/status', '/webadmin-proxy/status'])
  const now = Date.now
  try {
    calls = []
    Date.now = () => now() + 31_000
    await fetchStatus()
    assert.deepEqual(asked(), ['/helper/status', '/webadmin-proxy/status'])
  } finally { Date.now = now }
  // The helper stops and another program takes the port: a call that fails leads to a check, not to a second try
  resetHelper()
  await fetchStatus()
  calls = []
  routes[url] = down()
  routes[`${HELPER_BASE}/helper/status`] = helperStatus({}, 'guess')
  assert.equal(await fetchStatus(), null)
  routes[url] = json({ installed: true })
  assert.equal(await fetchStatus(), null)
  assert.equal(helperState().link, 'refused')
  assert.equal(asked().filter(p => p === '/webadmin-proxy/status').length, 1)
})

test('a call made while a failed one is being checked waits for that check', async () => {
  const url = `${HELPER_BASE}/webadmin-proxy/status`
  store.set(KEY, PAIRED)
  const routes: Record<string, Reply> = { [`${HELPER_BASE}/helper/status`]: helperStatus(), [url]: json({ installed: true }) }
  open(WEB, { 'loopback-network': 'granted' }, routes)
  await fetchStatus()
  calls = []
  routes[url] = down()
  routes[`${HELPER_BASE}/helper/status`] = helperStatus({}, 'guess')
  const first = fetchStatus()
  while (!calls.some(c => c.url.includes('/helper/status'))) await new Promise(r => setImmediate(r))
  assert.deepEqual([await fetchStatus(), await first], [null, null])
  assert.equal(calls.filter(c => c.url === url).length, 1)
})

test('a token kept by an older page, without an id, is not a pairing', async () => {
  for (const old of [TOKEN, JSON.stringify({ token: TOKEN }), '{']) {
    store.set(KEY, old)
    open(WEB, { 'loopback-network': 'granted' }, {})
    assert.equal(helperState().link, 'none')
    assert.equal(readPairing(), null)
  }
})

test('pairing keeps the token and tells the pages; a wrong code keeps nothing', async () => {
  open(WEB, { 'loopback-network': 'granted' }, { [`${HELPER_BASE}/helper/status`]: helperStatus({ paired: false }), [`${HELPER_BASE}/helper/pair`]: json({ success: false, error: 'bad_code', message: 'x' }, 400) })
  assert.equal(await checkHelper({ click: true }), 'code')
  const wrong = await pairHelper('111111')
  assert.ok(!wrong.ok && wrong.error === 'bad_code')
  assert.equal(readPairing(), null)
  globalThis.fetch = (async () => json({ token: TOKEN })) as typeof fetch
  assert.equal((await pairHelper('482913')).ok, false) // no id: an older helper
  globalThis.fetch = (async () => json({ id: ID, token: TOKEN })) as typeof fetch
  assert.deepEqual(await pairHelper('482913'), { ok: true })
  assert.deepEqual(readPairing(), { id: ID, token: TOKEN })
  assert.equal(helperState().link, 'ready')
  assert.equal(helperState().epoch, 1)
})

test('unpairing forgets the pairing here, and tells a helper that proves who it is', async () => {
  store.set(KEY, PAIRED)
  open(WEB, { 'loopback-network': 'granted' }, {})
  await unpairHelper()
  assert.equal(readPairing(), null)
  assert.equal(helperState().link, 'none')
  assert.ok(!JSON.stringify(calls).includes(TOKEN))
  store.set(KEY, PAIRED)
  open(WEB, { 'loopback-network': 'granted' }, { [`${HELPER_BASE}/helper/status`]: helperStatus(), [`${HELPER_BASE}/helper/unpair`]: json({ success: true }) })
  await unpairHelper()
  const last = calls[calls.length - 1]
  assert.deepEqual([last.url, last.method, last.headers.Authorization], [`${HELPER_BASE}/helper/unpair`, 'POST', `Bearer ${TOKEN}`])
  assert.equal(helperState().link, 'none')
})

test('401 not_paired asks for a new pairing; 401 not_logged_in is about Webadmin', async () => {
  const url = `${HELPER_BASE}/webadmin-proxy/stats?env=production&from=1&to=2`
  store.set(KEY, PAIRED)
  open(WEB, { 'loopback-network': 'granted' }, { [`${HELPER_BASE}/helper/status`]: helperStatus(), [url]: json({ success: false, error: 'not_logged_in', message: 'm' }, 401) })
  await assert.rejects(fetchStats('production', 1, 2), (e: WebadminError) => e.code === 'not_logged_in')
  assert.equal(readPairing()?.token, TOKEN)
  open(WEB, { 'loopback-network': 'granted' }, { [`${HELPER_BASE}/helper/status`]: helperStatus(), [url]: json({ success: false, error: 'not_paired', message: 'm' }, 401) })
  await assert.rejects(fetchStats('production', 1, 2), (e: WebadminError) => e.code === 'helper_revoked')
  assert.equal(readPairing()?.token, TOKEN)
  assert.equal(helperState().link, 'revoked')
})

test('the helper going away and coming back: pages are told once', async () => {
  store.set(KEY, PAIRED)
  const routes: Record<string, Reply> = { [`${HELPER_BASE}/helper/status`]: helperStatus(), [`${HELPER_BASE}/webadmin-proxy/status`]: json({ installed: true }) }
  open(WEB, { 'loopback-network': 'granted' }, routes)
  assert.ok(await fetchStatus())
  assert.equal(helperState().epoch, 0) // the first check of a visit is not news
  for (const k of Object.keys(routes)) routes[k] = down()
  assert.equal(await fetchStatus(), null)
  assert.equal(helperState().link, 'off')
  routes[`${HELPER_BASE}/helper/status`] = helperStatus()
  assert.equal(await checkHelper({ click: true }), 'ready')
  assert.equal(helperState().epoch, 1)
})

test('a cancelled wait for the browser changes nothing', async () => {
  open(WEB, { 'loopback-network': 'prompt' }, {})
  globalThis.fetch = ((_: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('x', 'AbortError'))))) as typeof fetch
  const stop = new AbortController()
  const wait = checkHelper({ click: true, signal: stop.signal })
  setTimeout(() => stop.abort(), 10)
  assert.equal(await wait, 'none')
  assert.equal(helperState().link, 'none')
})

test('a chat cut halfway: the link problem is the error, for a broken stream and for one that just ends', async () => {
  for (const clean of [true, false]) {
    store.set(KEY, PAIRED)
    const routes: Record<string, Reply> = { [`${HELPER_BASE}/helper/status`]: helperStatus() }
    routes[`${HELPER_BASE}/ai-proxy/chat`] = () => {
      let n = 0
      return new Response(new ReadableStream({ pull(c) {
        if (!n++) return c.enqueue(new TextEncoder().encode('data: {"type":"text","text":"Xin"}\n\n'))
        routes[`${HELPER_BASE}/helper/status`] = down()
        if (clean) c.close(); else c.error(new TypeError('network error'))
      } }), { headers: { 'Content-Type': 'text/event-stream' } })
    }
    open(WEB, { 'loopback-network': 'granted' }, routes)
    const seen: ChatEvent[] = []
    await assert.rejects(streamChat('claude_code', 'chat-12345', 'hỏi', false, null, '', e => seen.push(e), new AbortController().signal), (e: AiError) => e.code === 'helper_off')
    assert.deepEqual(seen, [{ type: 'text', text: 'Xin' }])
  }
})

test('a chat that ends with done does not ask the helper again', async () => {
  store.set(KEY, PAIRED)
  open(WEB, { 'loopback-network': 'granted' }, {
    [`${HELPER_BASE}/helper/status`]: helperStatus(),
    [`${HELPER_BASE}/ai-proxy/chat`]: () => new Response('data: {"type":"done","costUsd":0,"todayUsd":0,"todayTurns":1,"todayTokens":9}\n\n', { headers: { 'Content-Type': 'text/event-stream' } }),
  })
  await streamChat('claude_code', 'chat-12345', 'hỏi', false, null, '', () => undefined, new AbortController().signal)
  assert.equal(toHelper().length, 2)
  assert.equal(await helperLost(), null)
})

test('readAiStatus: only Claude Code counts through the helper', () => {
  const on = { connected: true, keyTail: 'abcd', model: 'm', todayTurns: 1, todayUsd: 0, todayTokens: 2 }
  const claudeCode = { installed: true, loggedIn: true, version: '2', plan: 'team' }
  const s = readAiStatus({ providers: { claude: on, claude_code: on }, claudeCode }, true)
  assert.ok(s.claude_code.connected && !s.claude.connected && !s.gemini.connected && !s.minimax.connected)
  assert.ok(readAiStatus({ providers: { claude: on }, claudeCode }, false).claude.connected)
})

test('texts: both causes when unsure, the update command, the right button', async () => {
  assert.match(linkText('off_or_blocked').text, /helper chưa chạy, hoặc trình duyệt/)
  assert.equal(linkText('old_helper').command, HELPER_UPDATE_COMMAND)
  assert.equal(linkText('old_page').action, 'reload')
  assert.equal(linkText('revoked').action, 'pair')
  assert.equal(new HelperLinkError('none').code, 'unavailable')
  await assert.rejects((open(WEB, {}, {}), proxyFetch('/ai-proxy/status')), HelperLinkError)
})

test('a fourth answer at the same time: the helper says why', async () => {
  store.set(KEY, PAIRED)
  open(WEB, { 'loopback-network': 'granted' }, { [`${HELPER_BASE}/helper/status`]: helperStatus(), [`${HELPER_BASE}/ai-proxy/chat`]: json({ success: false, error: 'too_many_chats', message: 'Đang có 3 câu trả lời.' }, 429) })
  await assert.rejects(streamChat('claude_code', 'chat-12345', 'hỏi', false, null, '', () => undefined, new AbortController().signal), (e: AiError) => e.message === 'Đang có 3 câu trả lời.')
})
