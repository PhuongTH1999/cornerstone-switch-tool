import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BACKEND_DOWN_MESSAGE, MIGRATION_MESSAGE, ROUTE_MISSING_MESSAGE, SNAPSHOT_MAX_BYTES, buildSnapshotBody, describeCreateFailure, extractLayout, networkFailureMessage, parseCreated, parseCreatedText, snapshotJsonPath, snapshotLink } from '../src/lib/devtools/snapshot'
import { DEFAULT_MINI_APP_URL } from '../src/lib/miniAppUrl'

const meta = { refId: ' R ', blockId: 'B1', platform: 'android' as const, env: 'staging' as const, appVersion: '50401' }
const layout = { first_loads: [], lazy_loads: [{ block_id: 'B1', data: [{ type: 'thin_banner', userID: 'u-1', note: 'keep' }] }], ml_model: {} }
const ID = '0b9f6f0e-1d2c-4a8e-9f10-aaaaaaaaaaaa'

test('envelope is unwrapped and only the layout is sent', () => {
  const built = buildSnapshotBody(JSON.stringify({ success: true, message: '', data: layout }), meta)
  assert.ok(built.ok)
  const body = JSON.parse(built.ok ? built.body : '{}')
  assert.deepEqual(Object.keys(body), ['layout', 'meta'])
  assert.deepEqual(Object.keys(body.layout).sort(), ['first_loads', 'lazy_loads', 'ml_model'])
  assert.deepEqual(body.meta, { refId: 'R', blockId: 'B1', platform: 'android', env: 'staging', appVersion: '50401' })
  const bare = buildSnapshotBody(JSON.stringify(layout), meta)
  assert.ok(bare.ok)
})

test('sensitive keys are masked client-side at any depth, other values are kept', () => {
  const text = JSON.stringify({ success: true, data: { ...layout, session: 'SECRETSESSION', lazy_loads: [{ block_id: 'B1', data: [{ agent_id: 7, nested: { phone: '0900', user_id: 'x' }, userID: 'u-1', note: 'keep' }] }] } })
  const built = buildSnapshotBody(text, meta)
  assert.ok(built.ok)
  const json = built.ok ? built.body : ''
  for (const leak of ['SECRETSESSION', '0900', 'u-1', '"x"']) assert.equal(json.includes(leak), false, leak)
  assert.ok(json.includes('"note":"keep"'))
  assert.equal(built.ok && built.masked.length, 5)
})

test('rejects non-layouts, failed API responses, bad env and oversize', () => {
  assert.match((extractLayout('nope') as { error: string }).error, /không phải JSON/)
  assert.match((extractLayout('{"a":1}') as { error: string }).error, /lazy_loads/)
  assert.match((extractLayout('{"first_loads":[]}') as { error: string }).error, /lazy_loads/)
  assert.equal(buildSnapshotBody(JSON.stringify(layout), { ...meta, refId: 'x'.repeat(101) }).ok, false)
  assert.equal(buildSnapshotBody(JSON.stringify(layout), { ...meta, refId: 'x'.repeat(100) }).ok, true)
  assert.match((extractLayout('{"success":false,"message":"x"}') as { error: string }).error, /success = false/)
  assert.equal(buildSnapshotBody(JSON.stringify(layout), { ...meta, env: 'production' as never }).ok, false)
  const big = JSON.stringify({ lazy_loads: [{ block_id: 'B', data: [{ pad: 'x'.repeat(SNAPSHOT_MAX_BYTES) }] }] })
  const result = buildSnapshotBody(big, meta)
  assert.equal(result.ok, false)
  assert.match((result as { error: string }).error, /vượt giới hạn 256 KB/)
})

test('create response parsing: id must be a uuid, expiresAt a date, errors are explained', () => {
  assert.deepEqual(parseCreated(201, { success: true, id: ID, expiresAt: '2026-11-07T10:00:00Z' }), { id: ID, expiresAt: '2026-11-07T10:00:00Z' })
  assert.throws(() => parseCreated(201, { id: 'x"><script>', expiresAt: '2026-11-07T10:00:00Z' }), /id không hợp lệ/)
  assert.throws(() => parseCreated(201, { id: ID, expiresAt: 'soon' }), /expiresAt/)
  assert.throws(() => parseCreated(413, { error: 'too big' }), /HTTP 413 · too big \(layout quá lớn\)/)
  assert.throws(() => parseCreated(429, { error: 'Too many' }), /HTTP 429 · Too many \(thử lại sau\)/)
})

test('deep link carries only the snapshot id', () => {
  const link = snapshotLink(DEFAULT_MINI_APP_URL, ID)
  assert.equal(decodeURIComponent(link.split('&params=')[1]), JSON.stringify({ snapshotId: ID }))
  assert.equal(link.includes('lazy_loads'), false)
  assert.equal(snapshotJsonPath(ID), `/cornerstone-package/layout-snapshots/${ID}/json`)
})

test('failure mapping: migration missing, route missing, backend down, server messages kept, status always shown', () => {
  const body503 = { error: 'Layout snapshot storage is not initialized' }
  assert.equal(describeCreateFailure(503, body503), `HTTP 503 · ${MIGRATION_MESSAGE}`)
  assert.match(MIGRATION_MESSAGE, /003_create_layout_snapshots\.sql.*Supabase SQL Editor.*LAYOUT_SNAPSHOT_API\.md/)
  // a different 503 keeps its own message
  assert.equal(describeCreateFailure(503, { error: 'Supabase down' }), 'HTTP 503 · Supabase down')

  // 404 with empty or HTML body: be-platform has no /layout-snapshots route; a JSON 404 keeps the API's message
  assert.equal(describeCreateFailure(404, undefined, ''), `HTTP 404 · ${ROUTE_MISSING_MESSAGE}`)
  assert.equal(describeCreateFailure(404, undefined, '<!DOCTYPE html><html>Cannot POST</html>'), `HTTP 404 · ${ROUTE_MISSING_MESSAGE}`)
  assert.equal(describeCreateFailure(200, undefined, '<html></html>'), `HTTP 200 · ${ROUTE_MISSING_MESSAGE}`)
  assert.equal(describeCreateFailure(404, { error: 'Snapshot not found' }), 'HTTP 404 · Snapshot not found')

  // proxy to :3000 refused: Vite answers 5xx with no JSON body; fetch itself throws on network errors
  assert.equal(describeCreateFailure(500, undefined, ''), `HTTP 500 · ${BACKEND_DOWN_MESSAGE}`)
  assert.equal(describeCreateFailure(502, undefined, 'Bad gateway'), `HTTP 502 · ${BACKEND_DOWN_MESSAGE}`)
  assert.equal(networkFailureMessage(), BACKEND_DOWN_MESSAGE)
  assert.match(BACKEND_DOWN_MESSAGE, /:3000/)

  // 400 and 413 keep the server's message
  assert.equal(describeCreateFailure(400, { error: 'lazy_loads must be an array' }), 'HTTP 400 · lazy_loads must be an array')
  assert.equal(describeCreateFailure(413, { error: 'Payload too large' }), 'HTTP 413 · Payload too large (layout quá lớn)')
  assert.equal(describeCreateFailure(400, { message: 'bad meta' }), 'HTTP 400 · bad meta')
  assert.equal(describeCreateFailure(418, { }), 'HTTP 418 · Lỗi không rõ')
  assert.equal(describeCreateFailure(400, undefined, 'plain'), 'HTTP 400 · Response không phải JSON (5 ký tự).')
})

test('parseCreatedText handles JSON and non-JSON bodies', () => {
  assert.deepEqual(parseCreatedText(201, JSON.stringify({ id: ID, expiresAt: '2026-11-07T10:00:00Z' })), { id: ID, expiresAt: '2026-11-07T10:00:00Z' })
  assert.throws(() => parseCreatedText(503, '{"error":"Layout snapshot storage is not initialized"}'), /migration `cornerstone-package\/migrations\/003/)
  assert.throws(() => parseCreatedText(404, ''), /chưa có route \/layout-snapshots/)
  assert.throws(() => parseCreatedText(500, ''), /:3000/)
})
