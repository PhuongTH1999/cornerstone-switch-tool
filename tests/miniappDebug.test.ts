import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { clientSource } from '../src/lib/miniappDebug/clientSource'
import { isFailure, readSessionFile, resultText } from '../src/lib/miniappDebug/events'
import type { DebugEvent } from '../src/lib/miniappDebug/api'

const URL_ = 'https://hub.example/api/hub/debug/ingest/ABC-234'

/** Run the snippet in a sandbox with a fake fetch and timers we control. */
function runSnippet(appId = 'vn.momo.test') {
  const posts: Array<{ url: string, body: { events: Array<Record<string, any>> } }> = []
  const timers: Array<() => void> = []
  const logged: unknown[][] = []
  let ingestStatus = 202
  const fetch = async (url: string, init?: { method?: string, body?: string }) => {
    if (url === URL_) {
      posts.push({ url, body: JSON.parse(init!.body!) })
      return { status: ingestStatus }
    }
    return { status: 200, clone: () => ({ text: async () => JSON.stringify({ accessToken: 'secret-token-123', ok: true }) }) }
  }
  const sandbox: Record<string, unknown> = {
    fetch,
    console: { log: (...a: unknown[]) => logged.push(a), info: () => {}, warn: () => {}, error: () => {} },
    setTimeout: (fn: () => void) => { timers.push(fn); return timers.length },
    clearTimeout: () => {},
    JSON, Date, Object, Array, String, Error, Number,
  }
  vm.createContext(sandbox)
  vm.runInContext(clientSource({ ingestUrl: URL_, appId, env: 'uat' }), sandbox)
  const flushTimers = () => { while (timers.length) timers.shift()!() }
  const tick = () => new Promise(resolve => setImmediate(resolve))
  return { sandbox, posts, logged, flushTimers, tick, setIngestStatus: (s: number) => { ingestStatus = s } }
}

test('snippet: sends hello, wraps fetch and console, masks secrets, batches', async () => {
  const s = runSnippet()
  await s.tick()
  assert.equal(s.posts.length, 1, 'hello is flushed right away')
  assert.equal(s.posts[0].body.events[0].type, 'hello')
  assert.equal(s.posts[0].body.events[0].data.appId, 'vn.momo.test')
  assert.equal(s.posts[0].body.events[0].data.env, 'uat')

  const hub = s.sandbox.HubDebug as Record<string, (...a: unknown[]) => void>
  await (s.sandbox.fetch as (u: string, i: object) => Promise<unknown>)('https://api.momo.vn/x/y?q=1', { method: 'POST', body: JSON.stringify({ phone: '0901234567', amount: 1 }) })
  await s.tick(); await s.tick()
  ;(s.sandbox.console as { log: (...a: unknown[]) => void }).log('hello', { otp: '123456' })
  hub.nav('A', 'B', { id: 1 })
  hub.track('screen_view', { screen: 'home', note: 'gọi 0987654321' })
  assert.equal(s.logged.length, 1, 'original console.log still runs')
  s.flushTimers()
  await s.tick()
  const events = s.posts.slice(1).flatMap(p => p.body.events)
  const api = events.find(e => e.type === 'api')!
  assert.equal(api.name, 'POST /x/y')
  assert.equal(api.status, '200')
  assert.equal(api.data.request.body.phone, '•••')
  assert.equal(api.data.response.body.accessToken, '•••')
  assert.equal(api.data.response.body.ok, true)
  const log = events.find(e => e.type === 'log')!
  assert.equal(log.data.args[1].otp, '•••')
  assert.equal(events.find(e => e.type === 'nav')!.name, 'A → B')
  assert.equal(events.find(e => e.type === 'track')!.data.props.note, 'gọi •••')
  // The ingest call itself is never recorded as an API event
  assert.ok(!events.some(e => String(e.name).includes('/debug/ingest/')))
})

test('snippet: stops sending once the session is gone', async () => {
  const s = runSnippet()
  await s.tick()
  s.setIngestStatus(404)
  ;(s.sandbox.HubDebug as Record<string, (...a: unknown[]) => void>).log('one')
  s.flushTimers(); await s.tick()
  const before = s.posts.length
  ;(s.sandbox.HubDebug as Record<string, (...a: unknown[]) => void>).log('two')
  s.flushTimers(); await s.tick()
  assert.equal(s.posts.length, before)
})

test('snippet escapes the inputs it embeds', () => {
  const src = clientSource({ ingestUrl: URL_, appId: "x'; alert(1); '", env: 'dev' })
  assert.ok(src.includes("appId: 'x\\'; alert(1); \\''"))
})

const ev = (patch: Partial<DebugEvent>): DebugEvent => ({ id: 1, at: '2026-12-11T03:42:00.000Z', type: 'log', name: '', status: null, duration_ms: null, data: null, ...patch })

test('failure and result text', () => {
  assert.equal(isFailure(ev({ type: 'api', status: '500' })), true)
  assert.equal(isFailure(ev({ type: 'api', status: '200' })), false)
  assert.equal(isFailure(ev({ type: 'api', status: 'network error' })), true)
  assert.equal(isFailure(ev({ type: 'error' })), true)
  assert.equal(resultText(ev({ type: 'api', status: '200', duration_ms: 1204 })), '200 · 1,20 s')
  assert.equal(resultText(ev({ type: 'track', status: 'sent' })), 'Đã gửi')
})

test('session files: exported shape, bare array, and bad input', () => {
  const exported = readSessionFile(JSON.stringify({ session: { code: 'ABC-234', label: null, client: null, event_count: 1, created_at: 'x', expires_at: 'y' }, events: [ev({ type: 'api', name: 'GET /a' })] }))
  assert.equal(exported.session.code, 'ABC-234')
  assert.equal(exported.events[0].name, 'GET /a')
  const bare = readSessionFile(JSON.stringify([{ at: '2026-12-11T00:00:00Z', type: 'weird', name: 'x' }]))
  assert.equal(bare.events[0].type, 'log')
  assert.equal(bare.session.code, 'FILE')
  assert.throws(() => readSessionFile('nope'), /JSON/)
  assert.throws(() => readSessionFile('{"events":[]}'), /không có sự kiện/)
})
