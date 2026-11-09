import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyLayoutHint, missingRequiredFields, normalizeInput, preCallWarning, PERSISTED_KEYS, PROXY_MISSING_MESSAGE, buildRequest, classifyProxyResponse, clearSavedFields, emptyLiveForm, parseCurl, pickPersistable, restoreForm, shellSplit } from '../src/lib/devtools/liveRequest'

const CURL = `curl 'https://m.mservice.io/cornerstone-portal-app/internal/v1/app' \\
  -H 'Content-Type: application/json' \\
  -H 'app_version: 50401' \\
  -H 'env: staging' \\
  -H 'authorization: Bearer SECRETTOKEN' \\
  --data-raw '{"userID":"u-1","agent_id":42,"ref_id":"AllServiceScreen","service_id":"Default","devicePerformance":"low-end","device_os":"IOS","app_code":"5.4.1","app_version":50401,"lang":"vi","session":"SESSIONVALUE","skipFirstLoadTypes":["popup","banner"],"extra":1}'`

test('shell tokenizer: quotes, line continuations, $-quotes', () => {
  assert.deepEqual(shellSplit(`curl -H 'a: b c' "x \\"y\\"" \\\n z`), ['curl', '-H', 'a: b c', 'x "y"', 'z'])
  assert.deepEqual(shellSplit(`-d $'{"a":"it\\'s"}'`), ['-d', `{"a":"it's"}`])
  assert.deepEqual(shellSplit(''), [])
})

test('curl parser fills the form from headers and body', () => {
  const r = parseCurl(CURL)
  assert.deepEqual(r.form, {
    env: 'staging', userID: 'u-1', agent_id: '42', ref_id: 'AllServiceScreen', service_id: 'Default', app_code: '5.4.1', app_version: '50401',
    lang: 'vi', session: 'SESSIONVALUE', devicePerformance: 'low-end', device_os: 'IOS', skipFirstLoadTypes: 'popup, banner',
  })
  assert.equal(r.blockedEnv, undefined)
})

test('curl parser warns about ignored headers and fields without echoing secret values', () => {
  const r = parseCurl(CURL)
  const text = r.warnings.join('\n')
  assert.match(text, /Header "authorization" bị bỏ qua/)
  assert.match(text, /extra/)
  for (const secret of ['SECRETTOKEN', 'SESSIONVALUE']) assert.equal(text.includes(secret), false)
})

test('curl parser: production env is blocked, other URL and method are flagged, non-curl is rejected', () => {
  const prod = parseCurl(`curl 'https://m.mservice.io/cornerstone-portal-app/internal/v1/app' -H 'env: production' -H 'app_version: 1' -d '{"ref_id":"R"}'`)
  assert.equal(prod.blockedEnv, 'production')
  assert.equal(prod.form.env, undefined)
  assert.equal(prod.form.app_version, '1')
  assert.match(prod.warnings.join(), /không được phép/)
  assert.match(parseCurl(`curl https://evil.example.com/x -X GET -d '{}'`).warnings.join('\n'), /Method GET[\s\S]*URL khác endpoint/)
  assert.match(parseCurl('wget x').warnings[0], /Không phải lệnh curl/)
  assert.match(parseCurl(`curl -d 'nope'`).warnings.join(), /không phải JSON object/)
  assert.match(parseCurl(`curl 'https://m.mservice.io/x'`).warnings.join(), /không có body/)
})

test('buildRequest: types, empty fields dropped, headers carry env and app_version', () => {
  const form = { ...emptyLiveForm(), ...parseCurl(CURL).form }
  const built = buildRequest(form)
  assert.deepEqual(built.errors, [])
  assert.deepEqual(built.headers, { 'Content-Type': 'application/json', app_version: '50401', env: 'staging' })
  const body = JSON.parse(built.body)
  assert.equal(body.agent_id, 42)
  assert.equal(body.app_version, 50401)
  assert.deepEqual(body.skipFirstLoadTypes, ['popup', 'banner'])
  const minimal = buildRequest({ ...emptyLiveForm(), ref_id: 'R', app_version: '1' })
  assert.deepEqual(JSON.parse(minimal.body), { ref_id: 'R', service_id: '', devicePerformance: 'high-end', device_os: 'ANDROID', app_version: 1, lang: 'vi' })
})

test('buildRequest validation', () => {
  assert.deepEqual(buildRequest(emptyLiveForm()).errors, ['Thiếu ref_id.', 'app_version phải là số nguyên (ví dụ 50401).'])
  assert.ok(buildRequest({ ...emptyLiveForm(), ref_id: 'R', app_version: '5.4.1' }).errors.length === 1)
  assert.deepEqual(buildRequest({ ...emptyLiveForm(), ref_id: 'R', app_version: '1', agent_id: 'abc' }).errors, ['agent_id phải là số.'])
})

test('persistence saves the test account but never ref_id or service_id', () => {
  assert.deepEqual([...PERSISTED_KEYS].sort(), ['agent_id', 'app_code', 'app_version', 'device_os', 'devicePerformance', 'env', 'lang', 'session', 'skipFirstLoadTypes', 'userID'].sort())
  const form = { ...emptyLiveForm(), ...parseCurl(CURL).form }
  const saved = pickPersistable(form) as Record<string, unknown>
  assert.equal('ref_id' in saved, false)
  assert.equal('service_id' in saved, false)
  assert.equal(saved.session, 'SESSIONVALUE')
  assert.equal(saved.userID, 'u-1')
  assert.equal(saved.agent_id, '42')
  const json = JSON.stringify(saved)
  assert.equal(json.includes('AllServiceScreen'), false)
  assert.equal(json.includes('Default'), false)
})

test('restoreForm round-trips the saved fields and ignores ref_id, service_id and unknown or badly typed values', () => {
  const form = { ...emptyLiveForm(), ...parseCurl(CURL).form }
  const restored = restoreForm(JSON.parse(JSON.stringify(pickPersistable(form))))
  assert.equal(restored.session, 'SESSIONVALUE')
  assert.equal(restored.userID, 'u-1')
  assert.equal(restored.agent_id, '42')
  assert.equal(restored.app_version, '50401')
  assert.equal(restored.ref_id, '')
  assert.equal(restored.service_id, '')
  // entries written by the previous version contained ref_id/service_id: they are dropped on restore
  const old = restoreForm({ ref_id: 'OLD', service_id: 'OLD', env: 'dev' })
  assert.deepEqual([old.ref_id, old.service_id, old.env], ['', '', 'dev'])
  const bad = restoreForm({ env: 'production', device_os: 'WINDOWS', session: 5, userID: {}, agent_id: null, lang: 'en', extra: 'x' })
  assert.deepEqual([bad.env, bad.device_os, bad.session, bad.userID, bad.agent_id, bad.lang], ['staging', 'ANDROID', '', '', '', 'en'])
  assert.deepEqual(restoreForm(null), emptyLiveForm())
})

test('clearSavedFields resets the remembered fields and keeps ref_id and service_id', () => {
  const form = { ...emptyLiveForm(), ...parseCurl(CURL).form, env: 'dev' as const }
  const cleared = clearSavedFields(form)
  assert.deepEqual(pickPersistable(cleared), pickPersistable(emptyLiveForm()))
  assert.equal(cleared.session, '')
  assert.equal(cleared.ref_id, 'AllServiceScreen')
  assert.equal(cleared.service_id, 'Default')
})

test('proxy response classification: missing proxy vs proxy errors vs upstream errors', () => {
  // proxy chưa mount: dev server cũ trả 404 rỗng, deploy chưa có function trả 404/HTML
  for (const [status, body] of [[404, ''], [404, 'Not Found'], [405, ''], [404, '<!doctype html><html></html>'], [200, '<!doctype html>']] as const) {
    const r = classifyProxyResponse(status, body)
    assert.equal(r.kind, 'proxy-missing', `${status} ${body.slice(0, 12)}`)
    assert.match((r as { message: string }).message, /npm run dev/)
    assert.equal((r as { message: string }).message, PROXY_MISSING_MESSAGE)
  }
  // lỗi JSON của chính proxy giữ message riêng, kể cả 404/405
  const env = classifyProxyResponse(403, JSON.stringify({ success: false, error: 'env_not_allowed', message: 'env "production" không được phép' }))
  assert.deepEqual(env, { kind: 'proxy-error', message: 'env "production" không được phép' })
  assert.equal(classifyProxyResponse(405, JSON.stringify({ success: false, error: 'method_not_allowed', message: 'Chỉ hỗ trợ POST.' })).kind, 'proxy-error')
  assert.equal(classifyProxyResponse(413, JSON.stringify({ success: false, error: 'body_too_large', message: 'x' })).kind, 'proxy-error')
  // lỗi từ upstream (JSON không có `error` của proxy) và JSON hợp lệ
  assert.deepEqual(classifyProxyResponse(401, '{"message":"bad session"}'), { kind: 'upstream-error', message: 'bad session' })
  assert.deepEqual(classifyProxyResponse(500, '{}'), { kind: 'upstream-error', message: 'HTTP 500' })
  assert.deepEqual(classifyProxyResponse(200, '{"success":true,"data":{}}'), { kind: 'ok', json: { success: true, data: {} } })
  // success=false do upstream trả với 200 vẫn là response hợp lệ cho Inspector
  assert.equal(classifyProxyResponse(200, '{"success":false,"message":"invalid session"}').kind, 'ok')
  // không JSON, không phải 404/405/HTML
  assert.deepEqual(classifyProxyResponse(500, 'oops'), { kind: 'not-json', message: 'Response không phải JSON (4 ký tự).' })
})

test('service_id key is always sent: trimmed value, or "" when blank; other blank text fields stay omitted', () => {
  const body = (service_id: string) => JSON.parse(buildRequest({ ...emptyLiveForm(), ref_id: 'R', app_version: '1', service_id }).body)
  assert.equal('service_id' in body(''), true)
  assert.equal(body('').service_id, '')
  assert.equal(body('   ').service_id, '')
  assert.equal(body(' topup_Viettel ').service_id, 'topup_Viettel')
  const minimal = body('')
  for (const omitted of ['userID', 'agent_id', 'app_code', 'session', 'skipFirstLoadTypes']) assert.equal(omitted in minimal, false, omitted)
})

test('a pair of quotes typed into a field means an empty string, in every text field', () => {
  assert.deepEqual(['""', "''", ' "" ', 'x', '"x"', '', '"'].map(normalizeInput), ['', '', '', 'x', '"x"', '', '"'])
  const form = { ...emptyLiveForm(), ref_id: 'R', app_version: '1', service_id: '""', userID: "''", app_code: '""', lang: '""', session: '""', agent_id: '""', skipFirstLoadTypes: '""' }
  const built = buildRequest(form)
  assert.deepEqual(built.errors, [])
  const body = JSON.parse(built.body)
  assert.equal(body.service_id, '')
  for (const omitted of ['userID', 'app_code', 'lang', 'session', 'agent_id', 'skipFirstLoadTypes']) assert.equal(omitted in body, false, omitted)
  // quotes around required fields leave them empty, so the existing validation still fires
  assert.deepEqual(buildRequest({ ...emptyLiveForm(), ref_id: '""', app_version: '""' }).errors, ['Thiếu ref_id.', 'app_version phải là số nguyên (ví dụ 50401).'])
  // and a real value with quotes inside is untouched
  assert.equal(JSON.parse(buildRequest({ ...emptyLiveForm(), ref_id: 'R', app_version: '1', service_id: '"a"' }).body).service_id, '"a"')
})

test('pre-call warning only concerns agent_id now; service_id is always sent', () => {
  assert.deepEqual(missingRequiredFields({ agent_id: '' }), ['agent_id'])
  assert.deepEqual(missingRequiredFields({ agent_id: ' ' }), ['agent_id'])
  assert.deepEqual(missingRequiredFields({ agent_id: '""' }), ['agent_id'])
  assert.deepEqual(missingRequiredFields({ agent_id: '42' }), [])
  assert.equal(preCallWarning({ agent_id: '42' }), null)
  assert.equal(preCallWarning({ agent_id: '' }), 'Thiếu agent_id: API sẽ trả lazy_loads rỗng (đã kiểm chứng với staging).')
  assert.equal(preCallWarning({ agent_id: '' })!.includes('service_id'), false)
  assert.deepEqual(buildRequest({ ...emptyLiveForm(), ref_id: 'R', app_version: '1' }).errors, [])
  const parsed = parseCurl(CURL).form
  assert.deepEqual([parsed.service_id, parsed.agent_id], ['Default', '42'])
})

test('empty layout hint: only agent_id is named as missing; otherwise the combination message with the sent service_id', () => {
  const empty = { success: true, data: { first_loads: [], lazy_loads: [] } }
  const body = (extra: object) => JSON.stringify({ ref_id: 'R', ...extra })
  assert.match(emptyLayoutHint(body({ service_id: '' }), empty)!, /thiếu agent_id: API trả rỗng khi thiếu agent_id/)
  assert.equal(emptyLayoutHint(body({ service_id: '' }), empty)!.includes('thiếu service_id'), false)
  const combo = emptyLayoutHint(body({ agent_id: 42, service_id: '' }), empty)!
  assert.match(combo, /tổ hợp ref_id, service_id và user này không có block nào \(service_id đã gửi: ""\)/)
  assert.match(emptyLayoutHint(body({ agent_id: 42, service_id: 'topup_Viettel' }), empty)!, /service_id đã gửi: "topup_Viettel"/)
  assert.match(emptyLayoutHint(body({ agent_id: 42 }), empty)!, /không có key service_id/)
  assert.match(emptyLayoutHint(body({ agent_id: ' ', service_id: '' }), empty)!, /thiếu agent_id/)
  assert.ok(emptyLayoutHint(body({ agent_id: 1, service_id: '' }), { first_loads: [], lazy_loads: [] }))
  assert.equal(emptyLayoutHint(body({}), { success: true, data: { lazy_loads: [{ block_id: 'B' }] } }), null)
  assert.equal(emptyLayoutHint(body({}), { success: false, message: 'x', data: { lazy_loads: [] } }), null)
  assert.equal(emptyLayoutHint(body({}), { success: true, data: { first_loads: [] } }), null)
  assert.equal(emptyLayoutHint(body({}), null), null)
  assert.match(emptyLayoutHint('not json', empty)!, /thiếu agent_id/)
})
