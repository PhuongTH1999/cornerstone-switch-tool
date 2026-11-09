import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkSduiRoot, emptyInspectInput, inspect, maskSensitive, maskText, nearBlockIds, targetBlockId } from '../src/lib/devtools/inspector'
import type { InspectInput, InspectPlatform } from '../src/lib/devtools/inspector'

const sduiRoot = { type: 'container', property: { id: 'root' }, value: { children: [{ type: 'text', value: 'Hi' }] }, style: {} }
const banner = { type: 'thin_banner', data: { items: [] } }
const block = (blockId: string, data: unknown[] = [banner]) => ({ block_id: blockId, data })
const run = (response: unknown, patch: Partial<InspectInput> = {}, platform: InspectPlatform = 'android') =>
  inspect({ ...emptyInspectInput(), text: typeof response === 'string' ? response : JSON.stringify(response), refId: 'R', blockId: 'B1', platform, ...patch })

test('happy path: matching block with a known zone renders on both platforms', () => {
  const r = run({ lazy_loads: [block('B1')] })
  assert.equal(r.verdict.renders, true)
  assert.equal(r.verdict.headline, 'Widget sẽ hiển thị')
  assert.equal(r.zones[0].renderer, 'ThinBanner')
  assert.equal(r.other?.differs, false)
})

test('C1 §4.1-2 edge: not JSON / not an object', () => {
  assert.match(run('{nope').parseError!, /JSON không hợp lệ/)
  assert.match(run('').parseError!, /Dán response/)
  assert.match(run('[1]').verdict.headline, /không phải object/)
})

test('C1 §4.3: top-level errorCode: Android honours it, iOS ignores it', () => {
  const response = { errorCode: 408, lazy_loads: [block('B1')] }
  const a = run(response, {}, 'android')
  assert.equal(a.verdict.errorCode, 408)
  assert.match(a.verdict.headline, /408 TIMEOUT/)
  const i = run(response, {}, 'ios')
  assert.equal(i.verdict.renders, true)
  assert.ok(i.notes.some(n => /iOS bỏ qua errorCode/.test(n)))
  assert.equal(a.other?.differs, true)
})

test('C1 §4.3: Android errorCode mapping', () => {
  const code = (n: number) => run({ errorCode: n }, {}, 'android').verdict.errorCode
  assert.deepEqual([204, 408, 520, 599, 500, 537, 598, 200, 400, 404, 600].map(code), [204, 408, 520, 599, 500, 500, 500, 520, 520, 520, 520])
  assert.equal(run({ errorCode: '408', lazy_loads: [block('B1')] }, {}, 'android').verdict.renders, true)
})

test('C1 §4.4: lazy_loads missing / not array / empty is 204 on both', () => {
  for (const response of [{}, { lazy_loads: 'x' }, { lazy_loads: [] }]) {
    for (const p of ['android', 'ios'] as const) {
      const v = run(response, {}, p).verdict
      assert.equal(v.renders, false)
      assert.equal(v.errorCode, 204)
    }
  }
})

test('C1 §4.5: non-object element in lazy_loads: Android drops it, iOS rejects the whole array', () => {
  const response = { lazy_loads: [1, block('B1')] }
  assert.equal(run(response, {}, 'android').verdict.renders, true)
  const ios = run(response, {}, 'ios')
  assert.equal(ios.verdict.renders, false)
  assert.equal(ios.verdict.errorCode, 204)
  assert.match(ios.verdict.reasons[0], /iOS từ chối cả mảng/)
})

test('C1 §4.6 / §2: no block_id match is empty without an error; exact, case-sensitive, first match wins', () => {
  const r = run({ lazy_loads: [block('b1'), block('B2')] })
  assert.equal(r.verdict.renders, false)
  assert.equal(r.verdict.errorCode, undefined)
  assert.equal(r.verdict.callback, 'onLoaded(null)')
  assert.deepEqual(r.nearMatches, ['b1', 'B2'])
  assert.equal(run({ lazy_loads: [block('b1')] }, {}, 'ios').verdict.callback, 'onLoaded(nil)')
  const dup = run({ lazy_loads: [block('B1', [banner]), block('B1', [])] })
  assert.equal(dup.verdict.renders, true)
  assert.ok(dup.notes.some(n => /2 block cùng block_id/.test(n)))
})

test('C1 §2: target block id per platform when blockId is empty', () => {
  const t = (platform: InspectPlatform, patch: Partial<InspectInput> = {}) => targetBlockId({ ...emptyInspectInput(), refId: 'R', blockId: '', platform, ...patch }).id
  assert.equal(t('android'), 'R')
  assert.equal(t('kmm-android'), '')
  assert.equal(t('ios', { passRefIdKey: true }), 'R')
  assert.equal(t('ios', { passRefIdKey: false }), 'HomeScreen_HomeNative_block_0')
  assert.equal(t('kmm-ios'), 'HomeScreen_HomeNative_block_0')
  assert.equal(t('android', { blockId: 'X' }), 'X')
  const kmm = run({ lazy_loads: [block('R')] }, { blockId: '' }, 'kmm-android')
  assert.equal(kmm.verdict.renders, false)
  assert.equal(run({ lazy_loads: [block('R')] }, { blockId: '' }, 'android').verdict.renders, true)
})

test('C1 §4.7: matched block without zones is empty but onLoaded fires', () => {
  for (const data of [[], undefined, 'x']) {
    const r = run({ lazy_loads: [{ block_id: 'B1', data }] })
    assert.equal(r.verdict.renders, false)
    assert.equal(r.verdict.callback, 'onLoaded(block)')
    assert.match(r.verdict.headline, /không có zone/)
  }
})

test('C1 §4.8: masthead_banner with defaultImage is not an error when data is empty or the block is missing', () => {
  const patch = { type: 'masthead_banner', defaultImage: 'https://x/y.png' }
  assert.equal(run({ lazy_loads: [block('B1', [])] }, patch).verdict.renders, true)
  assert.equal(run({ lazy_loads: [block('OTHER')] }, patch).verdict.renders, true)
  assert.equal(run({ lazy_loads: [block('OTHER')] }, { type: 'masthead_banner' }).verdict.renders, false)
})

test('C1 §3: zone type to renderer, unknown types skipped, others still render', () => {
  const r = run({ lazy_loads: [block('B1', [{ type: 'nope' }, { type: 'banner' }, { type: 'qlct_widget' }, { type: 'floating_icon' }, 5, {}])] })
  assert.equal(r.verdict.renders, true)
  assert.deepEqual(r.zones.map(z => z.renders), [false, true, false, false, false, false])
  assert.equal(r.zones[1].renderer, 'FullBanner')
  assert.equal(run({ lazy_loads: [block('B1', [{ type: 'banner' }])] }, {}, 'ios').zones[0].renderer, 'ThinBanner (tỉ lệ 351:56)')
  assert.match(r.zones[2].note, /Android không biết/)
  assert.match(run({ lazy_loads: [block('B1', [{ type: 'qlct_widget' }])] }, {}, 'ios').zones[0].note, /nhận diện nhưng không render/)
  const none = run({ lazy_loads: [block('B1', [{ type: 'nope' }])] })
  assert.equal(none.verdict.renders, false)
  assert.match(none.verdict.reasons[0], /zone\[0\] nope/)
})

test('C1 §3/§4.10-11: template_widget needs an UPPER_CASE templateType and data', () => {
  const zone = (extra: object) => run({ lazy_loads: [block('B1', [{ type: 'template_widget', ...extra }])] })
  assert.equal(zone({ templateType: 'RATING_WIDGET', data: { a: 1 } }).verdict.renders, true)
  assert.equal(zone({ data: {} }).verdict.renders, false)
  assert.match(zone({ templateType: 'rating_widget', data: {} }).zones[0].note, /HOA/)
  assert.equal(zone({ templateType: 'RATING_WIDGET' }).verdict.renders, false)
  const ios = (data: unknown) => run({ lazy_loads: [block('B1', [{ type: 'template_widget', templateType: 'INFO_WIDGET', data }])] }, {}, 'ios').verdict.renders
  assert.deepEqual([ios([]), ios('x'), ios([{}]), ios({})], [false, false, true, true])
})

test('C1 §5: SDUI in server_driven_widget: Android needs an object, iOS takes the first array element', () => {
  const zone = (data: unknown) => ({ lazy_loads: [block('B1', [{ type: 'server_driven_widget', data }])] })
  assert.equal(run(zone(sduiRoot)).verdict.renders, true)
  assert.equal(run(zone([sduiRoot]), {}, 'android').verdict.renders, false)
  assert.equal(run(zone([sduiRoot]), {}, 'ios').verdict.renders, true)
  assert.equal(run(zone([sduiRoot]), {}, 'ios').other?.differs, true)
})

test('C1 §5: SDUI_WIDGET template accepts object, array and the data wrapper retry', () => {
  const tpl = (data: unknown) => run({ lazy_loads: [block('B1', [{ type: 'template_widget', templateType: 'SDUI_WIDGET', data }])] })
  assert.equal(tpl(sduiRoot).verdict.renders, true)
  assert.equal(tpl([sduiRoot]).verdict.renders, true)
  assert.equal(tpl({ data: sduiRoot }).verdict.renders, true)
  assert.equal(tpl({ type: 'bogus' }).verdict.renders, false)
})

test('SDUI root check: unknown type, bad property, nested children, spec 1.1.1 types accepted', () => {
  assert.equal(checkSduiRoot(sduiRoot).ok, true)
  assert.equal(checkSduiRoot({ type: 'tag', value: 'x' }).ok, true)
  assert.match(checkSduiRoot({ type: 'wat', value: 1 }).errors[0], /không phải component SDUI/)
  assert.match(checkSduiRoot({ value: 1 }).errors[0], /thiếu type/)
  assert.match(checkSduiRoot({ type: 'text', value: 'x', property: 'bad' }).errors[0], /property/)
  const nested = checkSduiRoot({ type: 'container', value: { children: [{ type: 'text', value: 'a' }, { type: 'nope', value: 1 }] } })
  assert.equal(nested.ok, false)
  assert.match(nested.errors[0], /children\[1\]/)
  assert.equal(checkSduiRoot('x').ok, false)
})

test('C1 §2 floating icon: first floating_icon zone in first_loads, otherwise empty without an error', () => {
  const ok = run({ first_loads: [{ type: 'x' }, { type: 'floating_icon' }] }, { showFloatingIcon: true })
  assert.equal(ok.verdict.renders, true)
  assert.equal(ok.blocks.filter(b => b.selected).length, 1)
  const none = run({ first_loads: [{ type: 'x' }], lazy_loads: [block('B1')] }, { showFloatingIcon: true })
  assert.equal(none.verdict.renders, false)
  assert.equal(none.verdict.errorCode, undefined)
  const ios = run({ first_loads: [1, { type: 'floating_icon' }] }, { showFloatingIcon: true }, 'ios')
  assert.equal(ios.verdict.renders, false)
})

test('API envelope {success, data} is unwrapped; bare data is accepted too', () => {
  const wrapped = run({ success: true, message: 'ok', data: { first_loads: [], lazy_loads: [block('B1')], ml_model: {} } })
  assert.equal(wrapped.verdict.renders, true)
  assert.ok(wrapped.notes[0].includes('bóc lớp "data"'))
  const bare = run({ first_loads: [], lazy_loads: [block('B1')] })
  assert.equal(bare.verdict.renders, true)
  assert.equal(bare.notes.some(n => /bóc lớp/.test(n)), false)
  const floating = run({ success: true, data: { first_loads: [{ type: 'floating_icon' }], lazy_loads: [] } }, { showFloatingIcon: true })
  assert.equal(floating.verdict.renders, true)
  // an envelope whose data has neither array is not unwrapped: lazy_loads is missing → 204
  assert.equal(run({ success: true, data: { other: 1 } }).verdict.errorCode, 204)
})

test('API envelope with success=false explains itself and keeps the message', () => {
  const r = run({ success: false, message: 'invalid session', data: null })
  assert.equal(r.verdict.renders, false)
  assert.match(r.verdict.headline, /success = false/)
  assert.match(r.verdict.reasons[0], /invalid session/)
})

test('masking: session, userID and agent_id are masked, everything else is untouched', () => {
  const input = { session: 'abc', lazy_loads: [{ block_id: 'B1', data: [], extra: { userID: 42, agent_id: 'a1', keep: 1, userId: '' } }] }
  const { value, paths } = maskSensitive(input)
  assert.deepEqual(paths, ['$.session', '$.lazy_loads[0].extra.userID', '$.lazy_loads[0].extra.agent_id'])
  assert.equal((value as { session: string }).session, '***')
  assert.equal(JSON.stringify(value).includes('abc'), false)
  assert.equal(JSON.stringify(value).includes('"keep":1'), true)
  assert.equal(maskText('{"a":1}'), null)
  assert.equal(maskText('nope'), null)
  assert.match(maskText('{"session":"s"}')!.text, /\*\*\*/)
  assert.deepEqual(run(input).maskedPaths.length, 3)
})

test('near block ids', () => {
  assert.deepEqual(nearBlockIds('Block_1', ['block_1', 'Other', 'Block_2']), ['block_1', 'Block_2'])
  assert.deepEqual(nearBlockIds('', ['a']), [])
  assert.deepEqual(nearBlockIds('abc', ['xyz']), [])
})
