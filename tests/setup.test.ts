import { afterEach, beforeEach, test } from 'node:test'
import { createHash, createHmac } from 'node:crypto'
import assert from 'node:assert/strict'
import { helperState, pairHelper, resetHelper, unpairHelper } from '../src/lib/helper/link'
import { HELPER_BASE, SETUP_FEATURES, helperCommands, proofMessage, type SetupFeature, type SetupItem, type SetupStatus } from '../src/lib/helper/protocol'
import { allReady, featureView, foldSetupRow, stateLine, hasXcode, homeView, isMac, loadSetup, lookAgain, missingNotes, needsPerf, phoneView, readSetupStatus, recheckSetup, resetSetup, setupState, type SetupState } from '../src/lib/helper/setup'

const TOKEN = 'helper-token-1'
const KEY = 'appHub.helper.pairing'
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const item = (id: SetupItem['id'], ready: boolean, over: Partial<SetupItem> = {}): SetupItem => ({ id, label: id, ready, ...over })
const feature = (...items: SetupItem[]) => ({ ready: items.every(i => i.ready || i.optional), items })
const machine = (over: Partial<Record<SetupFeature, ReturnType<typeof feature>>> = {}): SetupStatus => ({
  platform: 'darwin', phones: [],
  features: {
    claude: feature(item('claude_code', true), item('claude_login', true)), feedback: feature(item('webadmin_cli', true), item('webadmin_login', true)),
    android: feature(item('adb', true), item('momo_perf', true)), iphone: feature(item('libimobiledevice', true), item('momo_perf', true), item('appium', true), item('xcode', false, { optional: true })), ...over,
  },
})
const NEEDS_LOGIN = { feedback: feature(item('webadmin_cli', true), item('webadmin_login', false, { label: 'đăng nhập Webadmin' })) }

let store: Map<string, string>
let calls: { url: string, auth?: string, method: string }[]
let helper: { up: boolean, setup: () => Response }
const real = { fetch: globalThis.fetch, navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator') }
const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
const asked = () => calls.filter(c => c.url.endsWith('/helper/setup'))
const settle = () => new Promise(resolve => setTimeout(resolve, 20))

beforeEach(() => {
  store = new Map([[KEY, JSON.stringify({ id: 'p1', token: TOKEN })]])
  calls = []
  helper = { up: true, setup: () => json(machine()) }
  define('location', { host: 'momo-app-hub.vercel.app', origin: 'https://momo-app-hub.vercel.app' })
  define('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) })
  define('navigator', { permissions: { query: async () => ({ state: 'granted' }) } })
  globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
    calls.push({ url: input.split('?')[0], method: init.method ?? 'GET', auth: (init.headers as Record<string, string> | undefined)?.Authorization })
    if (!helper.up) throw new TypeError('Failed to fetch')
    const url = new URL(input)
    if (url.pathname === '/helper/setup') return helper.setup()
    if (url.pathname === '/helper/pair') return json({ id: 'p2', token: TOKEN })
    const q = url.searchParams
    const proof = createHmac('sha256', createHash('sha256').update(TOKEN).digest()).update(proofMessage(location.origin, q.get('id') ?? '', q.get('nonce') ?? '')).digest('hex')
    return json({ app: 'app-hub-helper', version: '0.1.0', protocol: 1, paired: !!q.get('id'), proof })
  }) as typeof fetch
  resetHelper(); resetSetup()
})
afterEach(() => {
  globalThis.fetch = real.fetch
  for (const name of ['location', 'localStorage']) Reflect.deleteProperty(globalThis, name)
  if (real.navigator) Object.defineProperty(globalThis, 'navigator', real.navigator)
})

test('every feature has a command, or none has and the page says why', () => {
  for (const c of [helperCommands({ build: 'abc' }), helperCommands({})]) {
    for (const what of ['all', ...SETUP_FEATURES] as const) assert.equal(!!c.setup(what), !c.problem, what)
    assert.equal(!!c.start, !c.problem)
  }
})

test('only a Mac: not Windows, Linux, phones or an iPad that calls itself a Mac', () => {
  assert.equal(isMac({ platform: 'MacIntel', maxTouchPoints: 0 }), true)
  assert.equal(isMac({ platform: 'MacIntel', userAgentData: { platform: 'macOS', mobile: false } }), true)
  assert.equal(isMac({ platform: 'MacIntel', maxTouchPoints: 5 }), false)
  assert.equal(isMac({ platform: 'iPhone', maxTouchPoints: 5 }), false)
  assert.equal(isMac({ platform: 'Win32', userAgentData: { platform: 'Windows' } }), false)
  assert.equal(isMac({ platform: 'Linux x86_64' }), false)
  assert.equal(isMac({ platform: 'Linux armv81', userAgentData: { platform: 'Android', mobile: true } }), false)
  assert.equal(isMac({}), false)
})

test('the answer is read with the token, only after the helper proved itself, and never posts', async () => {
  await loadSetup()
  assert.deepEqual(calls.map(c => c.url.replace(HELPER_BASE, '')), ['/helper/status', '/helper/setup'])
  assert.equal(calls[0].auth, undefined)
  assert.equal(asked()[0].auth, `Bearer ${TOKEN}`)
  assert.ok(calls.every(c => c.method === 'GET'))
  assert.equal(allReady(setupState().status), true)
  assert.equal(setupState().checking, false)
})

test('coming back to the tab does not ask again at once; Kiểm tra lại does', async () => {
  await loadSetup()
  await loadSetup()
  lookAgain(); await settle()
  assert.equal(asked().length, 1)
  await recheckSetup()
  assert.equal(asked().length, 2)
})

test('two askers at the same time share one call', async () => {
  await Promise.all([loadSetup(), loadSetup(), loadSetup(true)])
  assert.equal(asked().length, 1)
})

test('not paired: coming back to the tab calls nothing on the machine', async () => {
  store.delete(KEY); resetHelper()
  lookAgain(); await settle()
  assert.equal(calls.length, 0)
})

test('an older helper does not know the question', async () => {
  helper.setup = () => json({ success: false, error: 'not_found', message: 'x' }, 404)
  await loadSetup()
  assert.equal(setupState().problem, 'old_helper')
  assert.equal(featureView('claude', 'ready', setupState()).text, 'Chưa xác minh')
  helper.setup = () => json(machine())
  await recheckSetup()
  assert.equal(setupState().problem, null)
  assert.equal(allReady(setupState().status), true)
})

test('an answer the page cannot show is a failed check, not a ready machine', async () => {
  for (const bad of [json({}), json({ ...machine(), phones: undefined }), json(null), json({ success: false }, 500), new Response('<html>')]) {
    resetSetup()
    helper.setup = () => bad
    await loadSetup()
    assert.equal(setupState().problem, 'failed')
    assert.equal(setupState().status, null)
  }
  assert.equal(readSetupStatus({ phones: [], features: { claude: { ready: true, items: [] } } }), null)
})

test('the helper goes away: what was ready is not claimed any more, and comes back by itself', async () => {
  await loadSetup()
  helper.up = false
  await loadSetup(true)
  assert.equal(helperState().link, 'off')
  assert.equal(setupState().status, null)
  assert.equal(setupState().checking, false)
  assert.equal(featureView('android', helperState().link, setupState()).text, 'Chưa xác minh')
  assert.equal(homeView(true, helperState().link, setupState()), 'away')
  helper.up = true
  lookAgain(); await settle()
  assert.equal(helperState().link, 'ready')
  await loadSetup()
  assert.equal(homeView(true, 'ready', setupState()), 'ready')
})

test('an answer that comes after the person disconnected is dropped', async () => {
  let answer = () => {}
  const wait = new Promise<void>(resolve => { answer = resolve })
  const fetchNow = globalThis.fetch
  globalThis.fetch = (async (url: string, init: RequestInit) => { if (String(url).endsWith('/helper/setup')) await wait; return fetchNow(url, init) }) as typeof fetch
  const run = loadSetup()
  await settle()
  await unpairHelper()
  answer(); await run
  assert.equal(setupState().status, null)
  assert.equal(store.has('appHub.setup.done'), false)
})

test('pairing again asks for a fresh answer', async () => {
  await loadSetup()
  await unpairHelper()
  await pairHelper('123456')
  await loadSetup()
  assert.equal(asked().length, 2)
})

test('what a card says', () => {
  const at = (status: SetupStatus | null, over: Partial<SetupState> = {}): SetupState => ({ status, checking: false, problem: null, folded: false, doneBefore: false, ...over })
  assert.deepEqual(featureView('claude', 'none', at(null)), { tone: 'none', text: 'Chưa xác minh' })
  assert.deepEqual(featureView('claude', 'unknown', at(null)), { tone: 'none', text: 'Đang kiểm tra…' })
  assert.deepEqual(featureView('claude', 'ready', at(null, { checking: true })), { tone: 'none', text: 'Đang kiểm tra…' })
  assert.deepEqual(featureView('claude', 'ready', at(null, { problem: 'failed' })), { tone: 'none', text: 'Chưa xác minh' })
  assert.deepEqual(featureView('feedback', 'ready', at(machine(NEEDS_LOGIN))), { tone: 'half', text: 'Chưa kết nối' })
  assert.deepEqual(featureView('claude', 'ready', at(machine({ claude: feature(item('claude_code', false), item('claude_login', false)) }))), { tone: 'half', text: 'Thiếu: claude_code, claude_login' })
  // Log & feedback: the tool is missing, or it only needs a sign-in
  const feedback = (cli: boolean, login: boolean) => featureView('feedback', 'ready', at(machine({ feedback: feature(item('webadmin_cli', cli), item('webadmin_login', login)) }))).text
  assert.deepEqual([feedback(false, false), feedback(true, false), feedback(true, true)], ['Thiếu: Webadmin CLI', 'Chưa kết nối', 'Sẵn sàng'])
  // The check itself failed: do not say it is not installed
  assert.deepEqual(featureView('claude', 'ready', at(machine({ claude: feature(item('claude_code', true), item('claude_login', false, { unknown: true })) }))), { tone: 'none', text: 'Chưa xác minh' })
  // Xcode is optional: an iPhone can be measured by hand
  assert.deepEqual(featureView('iphone', 'ready', at(machine())), { tone: 'ok', text: 'Sẵn sàng' })
  assert.equal(hasXcode(machine()), false)
  // momo-perf comes from the download button, so its note is not repeated
  const noPerf = machine({ android: feature(item('adb', true), item('momo_perf', false, { label: 'momo-perf', note: 'Tải momo-perf' })) })
  assert.equal(featureView('android', 'ready', at(noPerf)).text, 'Thiếu: momo-perf')
  assert.deepEqual(missingNotes('android', noPerf), [])
  assert.equal(needsPerf('android', noPerf), true)
  assert.equal(needsPerf('claude', noPerf), false)
  assert.equal(needsPerf('android', null), false)
  assert.equal(needsPerf('android', machine({ android: feature(item('momo_perf', false, { unknown: true })) })), false)
  assert.equal(needsPerf('android', machine({ android: feature(item('momo_perf', false, { unknown: true })) }), true), true)
  assert.equal(needsPerf('android', machine({ android: feature(item('momo_perf', true)) }), true), false)
  assert.deepEqual(missingNotes('iphone', machine({ iphone: feature(item('appium', false, { note: 'Thiếu driver xcuitest' })) })), ['Thiếu driver xcuitest'])
  assert.deepEqual(missingNotes('iphone', machine({ iphone: feature(item('xcode', false, { optional: true, note: 'x' })) })), [])
})

test('phones: a name or the short serial, and what to fix', () => {
  assert.deepEqual(phoneView({ kind: 'android', name: 'Pixel 8', serial: 'A', state: 'ready' }), { name: 'Pixel 8', text: 'đã kết nối' })
  const locked = phoneView({ kind: 'android', name: '', serial: 'R58N…41VZ', state: 'unauthorized' })
  assert.equal(locked.name, 'Máy R58N…41VZ')
  assert.equal(locked.warn, 'chưa cho phép.')
  assert.ok(locked.fix)
  assert.deepEqual(phoneView({ kind: 'android', name: 'Pixel 8', serial: 'A', state: 'ready', momoUat: false, note: 'Chưa có app MoMo bản UAT.' }), { name: 'Pixel 8', warn: 'chưa có app MoMo bản UAT.' })
  assert.deepEqual(phoneView({ kind: 'iphone', name: 'iPhone', serial: 'A', state: 'plugged_in', note: 'Nếu iPhone hỏi, bấm Tin cậy.' }), { name: 'iPhone', text: 'đã cắm cáp.', fix: 'Nếu iPhone hỏi, bấm Tin cậy.' })
})

test('Home: the row or one line, never gone on a Mac; folding it is kept in this browser', async () => {
  const now = () => homeView(true, helperState().link, setupState())
  helper.setup = () => json(machine(NEEDS_LOGIN))
  assert.equal(now(), 'row')
  await loadSetup()
  assert.equal(now(), 'row')
  assert.equal(homeView(false, 'ready', setupState()), 'nothing')
  const folded = () => stateLine(helperState().link, setupState())
  assert.equal(folded(), '3/4 sẵn sàng')
  foldSetupRow(true)
  resetSetup()
  assert.equal(setupState().folded, true)
  assert.equal(now(), 'row')
  assert.equal(folded(), 'Đang kiểm tra…')
  assert.equal(stateLine('off', setupState()), 'Chưa kết nối')
  assert.equal(stateLine('ready', { ...setupState(), problem: 'failed' }), 'Chưa xác minh')
  foldSetupRow(false)
  resetSetup()
  assert.equal(setupState().folded, false)
  // A browser where the row was hidden, before it could be folded
  localStorage.setItem('appHub.setup.hidden', '1')
  resetSetup()
  assert.equal(setupState().folded, true)
  assert.equal(now(), 'row')
  helper.setup = () => json(machine())
  await loadSetup(true)
  assert.equal(now(), 'ready')
  // The next visit, before the helper has answered
  resetHelper(); resetSetup()
  assert.equal(now(), 'checking')
  // Something was removed from the machine since
  helper.setup = () => json(machine(NEEDS_LOGIN))
  await loadSetup()
  assert.equal(now(), 'row')
  resetSetup()
  assert.equal(setupState().doneBefore, false)
})
