import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MASK, maskSecrets } from '../src/lib/feedbackLog/mask'
import { entryFields, extractPayload, parseKvMap, parseLog } from '../src/lib/feedbackLog/parse'
import { analyzeLog } from '../src/lib/feedbackLog/analyze'
import { analyzeCornerstone } from '../src/lib/feedbackLog/cornerstone'

// Synthetic log: same shapes as a real feedback log, no real user data.
const text = readFileSync(new URL('./fixtures/feedback-log-sample.yml', import.meta.url), 'utf8')
const parsed = parseLog(text)
const overview = analyzeLog(parsed)
const cns = analyzeCornerstone(parsed, overview.appNames)

test('parses lines, batches, prefixes and time', () => {
  assert.equal(parsed.entries.length, 16)
  assert.equal(parsed.batches, 2)
  assert.equal(parsed.timezone, 'GMT+07:00')
  const first = parsed.entries[0]
  assert.equal(first.clock, '10:00:00.100')
  assert.equal(first.time, Date.UTC(2026, 11, 10, 3, 0, 0, 100))
  assert.deepEqual(parsed.entries[1].modules, ['MiniAppFlow', 'RNAppContainerView'])
  const cnsLine = parsed.entries.find(e => e.kind === 'cns')!
  assert.equal(cnsLine.appId, 'vn.momo.paylaterverse')
  assert.equal(cnsLine.build, '2157')
  assert.equal(parsed.entries.find(e => e.level === 'ERROR')!.kind, 'error')
})

test('classifies kinds and flags noise', () => {
  const kinds = parsed.entries.map(e => e.kind)
  for (const kind of ['open', 'screen', 'http', 'cns', 'tracking', 'load', 'version', 'error', 'feedback']) assert.ok(kinds.includes(kind as never), kind)
  const chatter = parsed.entries.find(e => e.message === 'background chatter')!
  assert.equal(chatter.noise, true)
  assert.equal(chatter.important, false)
})

test('masks secrets everywhere: headers, bodies, phones, query tokens, User-Agent', () => {
  const all = parsed.entries.map(e => e.raw).join('\n')
  for (const secret of ['abcdefghijklmnopqrstuvwxyz', '123456789', 's-1234567890', '0901234567', '0987654321', 'AAAABBBBCCCC', 'xyz123456']) {
    assert.ok(!all.includes(secret), `leaked ${secret}`)
  }
  assert.ok(parsed.maskedCount >= 8)
  // Non-secret values stay
  assert.ok(all.includes('"device_os":"ANDROID"'))
  assert.equal(maskSecrets('{"isEnableNonTokenFeedback":true,"errorCode":4434}').count, 0)
  assert.equal(maskSecrets('token=abc12345&x=1').text, `token=${MASK}&x=1`)
})

test('HTTP header with the logger\'s own "****" pairs is still parsed', () => {
  const home = parsed.entries.find(e => e.http?.path.endsWith('/v1/home'))!
  assert.equal(home.http!.header!.device_os, 'ANDROID')
  assert.equal(home.http!.header!.authorization, MASK)
  assert.equal((home.http!.body as Record<string, unknown>).ref_id, 'HomeScreen')
  assert.equal(home.http!.path, 'm.mservice.io/cornerstone-portal-api/v1/home')
})

test('Java map parser: nested maps, lists, embedded JSON, commas inside values, cut lines', () => {
  assert.deepEqual(parseKvMap('{a=1, b={c=x, d=[p, q]}, e={"k":true}, f=null}'), { a: 1, b: { c: 'x', d: ['p', 'q'] }, e: { k: true }, f: null })
  assert.deepEqual(parseKvMap('{issueDesc=tiền, có phí không , label=X}'), { issueDesc: 'tiền, có phí không', label: 'X' })
  // The open line in the fixture is cut by the logger and has a stray quote
  const open = parsed.entries.find(e => e.kind === 'open' && e.message.includes('paylater'))!
  const props = extractPayload(open.message) as Record<string, unknown>
  assert.equal(props.appId, 'vn.momo.paylaterverse')
  assert.deepEqual(props.name, { vi: 'Ví Trả Sau', en: 'Paylater' })
})

test('entryFields splits message and payload for the JSON tree', () => {
  const fields = entryFields(parsed.entries.find(e => e.kind === 'tracking')!)
  assert.equal(fields.appId, 'vn.momo.paylaterverse')
  assert.deepEqual(fields.payload, { message: 'Đã có lỗi xảy ra', errorCode: 4434, requestId: 'r-1' })
})

test('overview: feedback text, device, names, journey', () => {
  assert.equal(overview.feedback?.text, 'tiền được dùng thế nào, có phí không')
  assert.equal(overview.feedback?.label, 'Góp ý khác')
  assert.equal(overview.feedback?.issueType, 'feedback')
  assert.equal(overview.feedback?.miniAppId, 'vn.momo.paylaterverse')
  assert.equal(overview.device.deviceName, 'Pixel 9')
  assert.equal(overview.device.appCode, '5.18.0')
  assert.equal(overview.appNames['vn.momo.paylaterverse'], 'Ví Trả Sau')
  assert.deepEqual(overview.journey.map(s => s.name), ['MoMo', 'Home', 'Ví Trả Sau'])
  assert.equal(overview.feedbackSource?.from, 'tabbar_home')
})

test('overview: issues, ranked with the feedback mini app first', () => {
  const ids = overview.issues.map(i => i.id)
  assert.equal(overview.issues[0].appId, 'vn.momo.paylaterverse')
  assert.ok(ids.includes('tracking:vn.momo.paylaterverse'))
  assert.ok(ids.some(id => id.startsWith('cns:')))
  assert.ok(ids.includes('error:AUTHEN'))
  assert.ok(ids.includes('version'))
  // 21 s silence after the payx request, ending in an ERROR line: flagged as a guess
  const gap = overview.issues.find(i => i.id.startsWith('gap:'))!
  assert.equal(gap.inferred, true)
  const app = overview.miniApps.find(a => a.appId === 'vn.momo.paylaterverse')!
  assert.deepEqual(app.loadTimesMs, [1130])
  assert.deepEqual(app.cnsPackages, ['1.0.4-cns-rc.9'])
})

test('cornerstone: block timing split at the request, Home without response', () => {
  assert.equal(cns.requestCount, 2)
  assert.equal(cns.homeRequests, 1)
  const block = cns.calls.find(c => c.blockId === 'pl_ref_block_2')!
  assert.equal(block.result, 'error')
  assert.equal(block.service, 'Ví Trả Sau')
  assert.equal(block.packageVersion, '1.0.4-cns-rc.9')
  assert.equal(block.variant, 'V5')
  assert.equal(block.waitMs, 500)
  assert.equal(block.apiMs, 250)
  assert.equal(block.totalMs, 750)
  assert.equal(block.entryIndexes.length, 4)
  const home = cns.calls.find(c => c.flow === 'home')!
  assert.equal(home.result, 'unknown')
  assert.equal(home.service, 'MoMo · Home')
  assert.equal(home.screen?.toRequestMs, 250)
  assert.deepEqual(cns.refIds.sort(), ['HomeScreen', 'pl_ref'])
  assert.deepEqual(cns.blockIds, ['pl_ref_block_2'])
  assert.deepEqual(cns.results, { success: 0, error: 1, unknown: 1 })
  assert.ok(cns.insights.some(i => i.level === 'danger'))
  // Header shown on the page: secrets masked, logger placeholders dropped
  assert.equal(cns.headers.find(h => h.key === 'authorization')?.masked, true)
  assert.ok(!cns.headers.some(h => h.key.startsWith('****')))
})

test('empty or foreign text gives no entries', () => {
  assert.equal(parseLog('hello\nworld').entries.length, 0)
})
