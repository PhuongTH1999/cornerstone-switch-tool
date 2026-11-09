import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CNS_UPSTREAM_URL, MAX_BODY_BYTES, handleCnsLayout, headerValue, validateProxyRequest } from '../src/lib/devtools/cnsProxy'
import type { ProxyRequest } from '../src/lib/devtools/cnsProxy'

const base = (patch: Partial<ProxyRequest> = {}): ProxyRequest => ({
  method: 'POST', headers: { env: 'staging', app_version: '50401', 'content-type': 'application/json' }, body: '{"ref_id":"R"}', ...patch,
})
const errorOf = (req: ProxyRequest) => {
  const v = validateProxyRequest(req)
  assert.equal(v.ok, false)
  return v.ok ? undefined! : { status: v.response.status, code: JSON.parse(v.response.body).error as string }
}

test('valid staging and dev requests pass; env is case-insensitive and header lookup too', () => {
  for (const env of ['staging', 'dev', 'STAGING', ' Dev ']) {
    const v = validateProxyRequest(base({ headers: { ENV: env, 'App_Version': '50401' } }))
    assert.equal(v.ok, true)
  }
  assert.equal(headerValue({ 'X-Foo': ['a', 'b'] }, 'x-foo'), 'a')
})

test('only the three allowed headers are forwarded, nothing else leaks', () => {
  const v = validateProxyRequest(base({ headers: { env: 'staging', app_version: '7', authorization: 'secret', cookie: 'c=1', 'x-forwarded-for': '1.1.1.1', session: 's' } }))
  assert.ok(v.ok)
  assert.deepEqual(Object.keys(v.ok ? v.headers : {}).sort(), ['Content-Type', 'app_version', 'env'])
  assert.deepEqual(v.ok && v.headers, { 'Content-Type': 'application/json', app_version: '7', env: 'staging' })
})

test('env allowlist: missing 400, production and anything else 403', () => {
  assert.deepEqual(errorOf(base({ headers: { app_version: '1' } })), { status: 400, code: 'env_required' })
  for (const env of ['production', 'prod', 'live', 'staging2', 'stagin', 'dev,production']) {
    assert.deepEqual(errorOf(base({ headers: { env, app_version: '1' } })), { status: 403, code: 'env_not_allowed' }, env)
  }
})

test('app_version must be an integer', () => {
  for (const v of ['', 'abc', '5.4.1', '-1', '1234567890', '12 3']) {
    assert.equal(errorOf(base({ headers: { env: 'dev', app_version: v } })).code, 'app_version_invalid', v)
  }
  assert.equal(errorOf(base({ headers: { env: 'dev' } })).code, 'app_version_invalid')
})

test('only POST; body must be a JSON object within 16 KB', () => {
  for (const method of ['GET', 'PUT', 'OPTIONS', 'DELETE', 'post']) assert.deepEqual(errorOf(base({ method })), { status: 405, code: 'method_not_allowed' })
  assert.equal(errorOf(base({ body: 'nope' })).code, 'body_invalid')
  assert.equal(errorOf(base({ body: '[1]' })).code, 'body_invalid')
  assert.equal(errorOf(base({ body: 'null' })).code, 'body_invalid')
  assert.deepEqual(errorOf(base({ body: JSON.stringify({ a: 'x'.repeat(MAX_BODY_BYTES) }) })), { status: 413, code: 'body_too_large' })
  assert.equal(validateProxyRequest(base({ body: JSON.stringify({ a: 'x'.repeat(MAX_BODY_BYTES - 20) }) })).ok, true)
  const multibyte = JSON.stringify({ a: 'ệ'.repeat(MAX_BODY_BYTES / 3) })
  assert.equal(errorOf(base({ body: multibyte })).code, 'body_too_large')
})

test('handler calls exactly the fixed upstream with POST, forwarded headers and body, no redirects', async () => {
  const calls: { url: string; init: Record<string, unknown> }[] = []
  const res = await handleCnsLayout(base({ headers: { env: 'dev', app_version: '9', authorization: 'x' } }), async (url, init) => {
    calls.push({ url, init })
    return { status: 200, text: async () => '{"success":true,"data":{}}' }
  })
  assert.equal(res.status, 200)
  assert.equal(res.body, '{"success":true,"data":{}}')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, CNS_UPSTREAM_URL)
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.redirect, 'manual')
  assert.equal(calls[0].init.body, '{"ref_id":"R"}')
  assert.deepEqual(calls[0].init.headers, { 'Content-Type': 'application/json', app_version: '9', env: 'dev' })
  assert.equal(res.headers['Cache-Control'], 'no-store')
})

test('rejected requests never reach the network', async () => {
  let called = false
  const doFetch = async () => { called = true; return { status: 200, text: async () => '{}' } }
  for (const req of [base({ method: 'GET' }), base({ headers: { env: 'production', app_version: '1' } }), base({ body: 'x' })]) {
    const res = await handleCnsLayout(req, doFetch)
    assert.ok(res.status >= 400)
  }
  assert.equal(called, false)
})

test('upstream status passes through; timeout is 504; network failure is 502', async () => {
  assert.equal((await handleCnsLayout(base(), async () => ({ status: 401, text: async () => '{"message":"x"}' }))).status, 401)
  const slow = await handleCnsLayout(base(), (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))), 20)
  assert.equal(slow.status, 504)
  assert.equal(JSON.parse(slow.body).error, 'upstream_timeout')
  const down = await handleCnsLayout(base(), async () => { throw new TypeError('fetch failed') })
  assert.equal(down.status, 502)
  assert.equal(JSON.parse(down.body).error, 'upstream_unreachable')
})

test('error responses never echo the request body or headers', async () => {
  const res = await handleCnsLayout(base({ headers: { env: 'prod', app_version: '1' }, body: '{"session":"TOPSECRET"}' }))
  assert.equal(res.body.includes('TOPSECRET'), false)
  const down = await handleCnsLayout(base({ body: '{"session":"TOPSECRET"}' }), async () => { throw new Error('boom TOPSECRET') })
  assert.equal(down.body.includes('TOPSECRET'), false)
})
