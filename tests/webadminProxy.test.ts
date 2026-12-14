import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PROXY_HEADER, checkLocalRequest, extractCliJson, isLocalHost, logFileName, parseListQuery, parseLogQuery, parseStatus,
  pickLogUrl, projectDetail, projectList,
} from '../src/lib/webadmin/feedbackProxy'
import { addDays, vnClock, vnDay, vnRange } from '../src/lib/webadmin/client'

const local = { host: 'localhost:5173', [PROXY_HEADER]: '1' }

test('only local GET requests with the App Hub header pass', () => {
  assert.equal(checkLocalRequest('GET', local), null)
  assert.equal(checkLocalRequest('GET', { host: '127.0.0.1:5173', [PROXY_HEADER]: '1', origin: 'http://localhost:5173' }), null)
  assert.equal(checkLocalRequest('POST', local)?.error, 'method_not_allowed')
  assert.equal(checkLocalRequest('GET', { host: 'localhost:5173' })?.error, 'missing_header')
  // DNS rebinding: an outside name that resolves to 127.0.0.1 still carries its own Host
  assert.equal(checkLocalRequest('GET', { host: 'evil.example:5173', [PROXY_HEADER]: '1' })?.error, 'not_local')
  assert.equal(checkLocalRequest('GET', { ...local, origin: 'https://evil.example' })?.error, 'origin_not_allowed')
  assert.equal(checkLocalRequest('GET', { ...local, origin: 'null' })?.error, 'origin_not_allowed')
  for (const h of ['localhost', '[::1]:5173', 'app.localhost:5173']) assert.ok(isLocalHost(h), h)
  for (const h of ['localhost.evil.com', '10.0.0.5:5173', 'cornerstone.vercel.app']) assert.ok(!isLocalHost(h), h)
})

const q = (o: Record<string, string>) => new URLSearchParams(o)
const range = { env: 'production', from: '1797094800000', to: '1797181200000' }

test('list query: valid input becomes --flag=value arguments', () => {
  const r = parseListQuery(q({ ...range, page: '2', limit: '50', appId: 'vn.momo.caishen', source: 'feedback', search: '  hoàn tiền\n ' }))
  assert.ok(r.ok)
  assert.equal(r.ok && r.env, 'production')
  assert.deepEqual(r.ok && r.args, [
    'feedback', 'list', '--startDate=1797094800000', '--endDate=1797181200000', '--page=2', '--limit=50', '--format=json',
    '--appId=vn.momo.caishen', '--source=feedback', '--search=hoàn tiền',
  ])
})

test('list query: env, range, paging and ids are validated', () => {
  const err = (o: Record<string, string>) => { const r = parseListQuery(q(o)); return r.ok ? '' : r.error }
  assert.equal(err({ ...range, env: 'prod' }), 'env_invalid')
  assert.equal(err({ ...range, env: '' }), 'env_invalid')
  assert.equal(err({ ...range, from: 'abc' }), 'range_invalid')
  assert.equal(err({ ...range, to: range.from }), 'range_invalid')
  assert.equal(err({ ...range, to: String(Number(range.from) + 32 * 86400000) }), 'range_too_long')
  assert.equal(err({ ...range, limit: '101' }), 'limit_invalid')
  assert.equal(err({ ...range, page: '0' }), 'page_invalid')
  // An argument can never become another flag or a shell token
  assert.equal(err({ ...range, appId: '--log' }), 'appId_invalid')
  assert.equal(err({ ...range, appId: 'a;rm -rf' }), 'appId_invalid')
  assert.equal(err({ ...range, source: '-x' }), 'source_invalid')
  for (const env of ['uat', 'staging', 'production', 'UAT']) assert.ok(parseListQuery(q({ ...range, env })).ok, env)
})

test('a search that looks like a flag stays the value of --search', () => {
  const r = parseListQuery(q({ ...range, search: '--log' }))
  assert.ok(r.ok)
  assert.equal(r.ok && r.args.at(-1), '--search=--log')
})

test('log query needs a numeric autoId', () => {
  const ok = parseLogQuery(q({ env: 'uat', autoId: '6084552' }))
  assert.deepEqual(ok.ok && ok.args, ['feedback', 'get', '--autoId=6084552', '--format=json'])
  assert.equal((parseLogQuery(q({ env: 'uat', autoId: '12a' })) as { error: string }).error, 'autoId_invalid')
  assert.equal((parseLogQuery(q({ env: 'live', autoId: '1' })) as { error: string }).error, 'env_invalid')
})

test('CLI output: JSON after the noise, errors and status=false', () => {
  const out = '\n[NETWORK LOG] GET https://am.mservice.io/miniapp/refactor/cli/feedbacks\n✓ Token refreshed successfully\n{\n  "status": true,\n  "data": []\n}\n'
  assert.deepEqual(extractCliJson(out, '- Querying feedback...\n'), { ok: true, json: { status: true, data: [] } })
  const auth = extractCliJson('', '✖ Authentication failed. Please run webadmin login\n')
  assert.equal(!auth.ok && auth.kind, 'auth')
  const apiFalse = extractCliJson('{\n "status": false,\n "message": "Forbidden"\n}', '')
  assert.equal(!apiFalse.ok && apiFalse.kind, 'error')
  assert.equal(!apiFalse.ok && apiFalse.message, 'Forbidden')
  const garbage = extractCliJson('hello', '')
  assert.equal(!garbage.ok && garbage.kind, 'not_json')
})

test('status box is read: env, auth and user name only', () => {
  const box = `
   ╭───────────  📊 Webadmin CLI Status  ───────────╮
   │   Environment: Production                      │
   │   Cell Team:   discovery                       │
   │   Auth:         Authenticated ✔                │
   │   User:        someone@mservice.com.vn         │
   │   Role:        admin                           │
   ╰────────────────────────────────────────────────╯`
  assert.deepEqual(parseStatus(box), { installed: true, loggedIn: true, expired: false, user: 'someone', env: 'production' })
  const out = parseStatus('│ Environment: UAT │\n│ Auth: Not logged in — run webadmin login │')
  assert.deepEqual(out, { installed: true, loggedIn: false, expired: false, user: '', env: 'uat' })
  assert.equal(parseStatus('Environment: Staging\nAuth: Expired ✖').expired, true)
})

test('personal fields never reach the browser', () => {
  const list = projectList({ data: [{ auto_gen_id: 7, agent_id: '0909', request_id: 'r', session_key_v2: 's', issue_desc: 'x', mini_app_id: 'vn.momo.a' }], pagination: { total: 504, page: 1, pageSize: 50 } })
  assert.equal(list.total, 504)
  assert.equal(list.rows[0].autoId, '7')
  assert.ok(!JSON.stringify(list).includes('0909'))
  const detail = projectDetail({ data: { auto_gen_id: 7, agent_id: '0909', session_key_v2: 'secret', log_urls: ['a'], image_urls: ['b'] } })
  assert.equal(detail.logCount, 1)
  assert.ok(!/0909|secret/.test(JSON.stringify(detail)))
  // Screenshots pass only as https momocdn.net links; anything else is dropped
  assert.deepEqual(detail.images, [])
})

test('log URL must be https on momocdn.net', () => {
  const pick = (urls: unknown[]) => pickLogUrl({ data: { log_urls: urls } })
  assert.equal(pick(['https://sa.momocdn.net/app/feature-feedback/ANDROID/text/plain/2026_12_13/1_log.yml']), 'https://sa.momocdn.net/app/feature-feedback/ANDROID/text/plain/2026_12_13/1_log.yml')
  assert.equal(pick(['http://sa.momocdn.net/x', 'https://evil.com/x', 'https://momocdn.net.evil.com/x', 'https://u:p@sa.momocdn.net/x']), null)
  assert.equal(pick(['nope', 'https://sa.momocdn.net/ok']), 'https://sa.momocdn.net/ok')
  assert.equal(pick([]), null)
  assert.equal(logFileName('7', 'https://sa.momocdn.net/a/39953084_2026-12-11T07_41_20.000Z_log.yml'), '39953084_2026-12-11T07_41_20.000Z_log.yml')
  assert.equal(logFileName('7', 'https://sa.momocdn.net/'), '7_log.yml')
})

test('days are counted in Vietnam time', () => {
  // 2026-12-12T17:30Z is already 13/12 in Vietnam
  assert.equal(vnDay(Date.parse('2026-12-12T17:30:00Z')), '2026-12-13')
  assert.deepEqual(vnRange('2026-12-13', '2026-12-13'), { from: Date.parse('2026-12-12T17:00:00Z'), to: Date.parse('2026-12-13T17:00:00Z') })
  assert.equal(addDays('2026-12-01', -1), '2026-11-30')
  assert.equal(vnClock('2026-12-13T04:50:14.000Z', '2026-12-13'), '11:50')
  assert.equal(vnClock('2026-12-12T04:50:14.000Z', '2026-12-13'), '12/12 11:50')
})
