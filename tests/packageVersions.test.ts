import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseVersionsResponse } from '../src/lib/packageVersions'
import { request } from '../src/lib/http'
import { getRequestSnapshot, dismissToast } from '../src/lib/requestFeedback'

const ok = { success: true, package_name: '@momo-platform/x', total_versions: 1, versions: [{ version: '1.0.0', release_date: '2026-11-01', changelog: '', created_at: '2026-11-01' }] }

test('package never synced is an empty list, not an error', () => {
  const result = parseVersionsResponse(404, { error: 'Package not found' }, '@momo-platform/native-widget')
  assert.deepEqual(result.versions, [])
  assert.equal(result.total_versions, 0)
  assert.equal(result.package_name, '@momo-platform/native-widget')
})

test('real errors still throw', () => {
  assert.throws(() => parseVersionsResponse(404, { error: 'Route not found' }, 'x'), /Route not found/)
  assert.throws(() => parseVersionsResponse(404, null, 'x'), /HTTP 404/)
  assert.throws(() => parseVersionsResponse(500, { error: 'boom' }, 'x'), /boom/)
  assert.throws(() => parseVersionsResponse(200, { success: false, message: 'nope' }, 'x'), /nope/)
  assert.throws(() => parseVersionsResponse(200, null, 'x'), /success = false/)
})

test('success passes through', () => {
  assert.equal(parseVersionsResponse(200, ok, 'x').versions.length, 1)
})

test('request returns passStatuses without throwing or toasting; other statuses still throw', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original; getRequestSnapshot().toasts.forEach(toast => dismissToast(toast.id)) })
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Package not found' }), { status: 404 })
  const before = getRequestSnapshot().toasts.length
  const response = await request('/p', {}, { passStatuses: [404] })
  assert.equal(response.status, 404)
  assert.deepEqual(await response.json(), { error: 'Package not found' })
  assert.equal(getRequestSnapshot().toasts.length, before)
  await assert.rejects(() => request('/p'), /Package not found/)
  globalThis.fetch = async () => new Response('{}', { status: 500 })
  await assert.rejects(() => request('/p', {}, { passStatuses: [404] }))
})
