import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MASK, maskSecrets } from '../src/lib/feedbackLog/mask'
import { TRUNCATED_KEY, appsOf, miniAppOf, entryFields, tryJson, extractPayload, parseKvMap, parseLog, tryTruncatedJson } from '../src/lib/feedbackLog/parse'
import { analyzeLog } from '../src/lib/feedbackLog/analyze'
import { beforeFeedback, buildFlows, buildSessionFlow } from '../src/lib/feedbackLog/flow'
import { SAME_SCREEN_MS, analyzeCornerstone, cnsLineRole, mixedRefIds, segmentsOf, type CnsCall } from '../src/lib/feedbackLog/cornerstone'

// Synthetic log: same shapes as a real feedback log, no real user data.
const text = readFileSync(new URL('./fixtures/feedback-log-sample.yml', import.meta.url), 'utf8')
const parsed = parseLog(text)
const overview = analyzeLog(parsed)
const cns = analyzeCornerstone(parsed, overview.appNames)

test('parses lines, batches, prefixes and time', () => {
  assert.equal(parsed.entries.length, 23)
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
  // Pairs inside a nested map, values cut off at the end of a line, keys that end in phone
  assert.equal(maskSecrets('{v=16, headers={wbSign=AAAA, x=1}}').text, `{v=16, headers={wbSign=${MASK}, x=1}}`)
  assert.equal(maskSecrets('{headers={wbmw=AAAA, wbmbk=BBBB}}').text, `{headers={wbmw=${MASK}, wbmbk=${MASK}}}`)
  assert.equal(maskSecrets('{"wbmtd":"abcdefgh Log message truncated').text, `{"wbmtd":"${MASK}"`)
  assert.equal(maskSecrets('{"source_agent_phone":"-12345678","bank":"970422"}').text, `{"source_agent_phone":"${MASK}","bank":"970422"}`)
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

test('cornerstone: block timing split at the HTTP line, Home without response', () => {
  assert.equal(cns.requestCount, 3)
  assert.equal(cns.homeRequests, 2)
  const block = cns.calls.find(c => c.blockId === 'pl_ref_block_2')!
  assert.equal(block.result, 'error')
  assert.equal(block.service, 'Ví Trả Sau')
  assert.equal(block.packageVersion, '1.0.4-cns-rc.9')
  assert.equal(block.variant, 'V5')
  // No sign line in this part of the log: mount → HTTP line cannot be split into prep and network
  assert.deepEqual(block.segments, [{ kind: 'unsplit', offset: 0, ms: 500 }, { kind: 'process', offset: 500, ms: 250 }])
  assert.equal(block.totalMs, 750)
  // + the widget's own [CORNERSTONE API] response line 150 ms after the SDK result
  assert.equal(block.entryIndexes.length, 5)
  assert.equal(block.widgetResponses.length, 1)
  assert.equal(parsed.entries[block.resultEntry!].message.includes('View Error Response'), true)
  const home = cns.calls.find(c => c.flow === 'home' && !c.response)!
  assert.equal(home.result, 'unknown')
  assert.equal(home.service, 'MoMo · Home')
  assert.equal(home.screen?.toRequestMs, 250)
  assert.deepEqual(cns.refIds.sort(), ['HomeScreen', 'pl_ref'])
  assert.deepEqual(cns.blockIds, ['pl_ref_block_2'])
  assert.deepEqual(cns.results, { success: 1, error: 1, unknown: 1 })
  assert.ok(cns.insights.some(i => i.level === 'danger'))
  // Header shown on the page: secrets masked, logger placeholders dropped
  assert.equal(cns.headers.find(h => h.key === 'authorization')?.masked, true)
  assert.ok(!cns.headers.some(h => h.key.startsWith('****')))
})

test('empty or foreign text gives no entries', () => {
  assert.equal(parseLog('hello\nworld').entries.length, 0)
})

test('cornerstone: SDK self-logs give the response and the moments of a call', () => {
  const call = cns.calls.find(c => c.flow === 'home' && c.response)!
  assert.equal(call.result, 'success')
  assert.equal(call.packageVersion, '0.1.14-rc-55.2')
  // init 32.000 → sign 33.000 → HTTP line (response back) 33.600 → parsedData 33.700
  assert.deepEqual(call.segments.map(g => [g.kind, g.ms]), [['prep', 1000], ['network', 600], ['process', 100]])
  assert.equal(call.totalMs, 1700)
  assert.deepEqual(call.backend && { ...call.backend, entry: 0 }, { status: 'success', errorCode: '0', durationMs: 598, entry: 0 })
  const response = call.response as Record<string, unknown>
  assert.deepEqual(response.first_loads, [])
  assert.equal(response[TRUNCATED_KEY], 'phần sau không có trong file log')
  assert.equal(call.entryIndexes.length, 6, 'init, sign, request, ops, parsedData, tracking')
  assert.deepEqual(cns.sdkLogs, { 'CORNERSTONE API': 1, init: 1, parsedData: 1, tracking: 1 })
  assert.ok(cns.insights.some(i => i.title.includes('chờ hơn 1 giây')))
  // Self-logging service lines are shown, never hidden as background noise
  const init = parsed.entries.find(e => e.message.startsWith('cornerstone::init'))!
  assert.equal(init.kind, 'cns')
  assert.equal(init.service, 'CORNERSTONE')
  assert.equal(init.noise, false)
  assert.equal(init.important, true)
  assert.equal(cnsLineRole(parsed.entries[call.requestEntry!])?.tone, 'req')
  assert.equal(cnsLineRole(parsed.entries[call.responseEntry!])?.tone, 'res')
})

test('logger placeholders: bare **** pairs are repaired too', () => {
  assert.deepEqual(tryJson('{"a":1,****,****,"b":"x"}'), { a: 1, '****1': MASK, '****2': MASK, b: 'x' })
})

test('truncated JSON keeps complete values and closes brackets', () => {
  assert.deepEqual(tryTruncatedJson('{"a":1,"b":[{"c":"x"},{"d":"cut her'), { a: 1, b: [{ c: 'x' }], [TRUNCATED_KEY]: 'phần sau không có trong file log' })
  assert.deepEqual(tryTruncatedJson('{"a":{"b":2}}'), { a: { b: 2 } })
  assert.equal(tryTruncatedJson('{"a'), undefined)
})

test('segments: only known moments are used', () => {
  assert.deepEqual(segmentsOf({ received: 10 }).segments, [])
  assert.equal(segmentsOf({ received: 10 }).totalMs, undefined)
  assert.deepEqual(segmentsOf({ init: 0, sign: 5, received: 20 }).segments.map(g => g.kind), ['prep', 'network'])
})

test('mini app filter: a line belongs to every app it is about, not only its [AppID]', () => {
  assert.deepEqual(appsOf('[Module: TimeoutWaiting] vn.momo.promotionhub[e@1] onStop'), ['vn.momo.promotionhub'])
  assert.deepEqual(appsOf('[Module: RNAppContainerView] [vn.momo.promotionhub][tabbar_promotion][] load'), ['vn.momo.promotionhub'])
  assert.deepEqual(appsOf('start miniapp with props: {code=x, appId=vn.momo.appx, sourceAppIdFromForTracking=vn.momo.promotionhub}'), ['vn.momo.appx'])
  assert.deepEqual(appsOf('--header: {"map_appId":"vn.momo.promotionhub"}', 'vn.momo.own'), ['vn.momo.own', 'vn.momo.promotionhub'])
  assert.deepEqual(appsOf('[vn.momo.core.engine.miniapp.Context] x'), [])
  const own = parsed.entries.filter(e => e.appId === 'vn.momo.paylaterverse').length
  const related = parsed.entries.filter(e => e.apps.includes('vn.momo.paylaterverse'))
  assert.ok(related.length > own)
  assert.ok(related.some(e => e.kind === 'open') && related.some(e => e.kind === 'load'))
})

test('mini app filter lists mini apps only: widgets and flows fold into their app', () => {
  assert.equal(miniAppOf('vn.momo.newsfeed.FeedComponentWidget'), 'vn.momo.newsfeed')
  assert.equal(miniAppOf('vn.momo.cornerstone.Widget2'), 'vn.momo.cornerstone')
  assert.equal(miniAppOf('vn.momo.platform.authentication'), 'vn.momo.platform')
  assert.equal(miniAppOf('vn.momo.web.reward_game_06'), 'vn.momo.web.reward_game_06')
  assert.equal(miniAppOf('vn.momo.web.reward_game_06.Widget'), 'vn.momo.web.reward_game_06')
  assert.equal(miniAppOf('vn.momo.promotionhub'), 'vn.momo.promotionhub')
  assert.deepEqual(appsOf('[vn.momo.expense.ExpenseWidget][w][] load', 'vn.momo.expense'), ['vn.momo.expense'])
})

test('Cornerstone: alert when one screen asks for two different ref_ids', () => {
  const call = (start: number, refId: string, appId = 'vn.momo.x') => ({ start, refId, appId, service: appId, startClock: '', blockId: '' }) as unknown as CnsCall
  // Same app, 300 ms apart, no screen change: one screen, two ref_ids
  const mixed = mixedRefIds([call(0, 'a'), call(300, 'b')], [])
  assert.equal(mixed.length, 1)
  assert.deepEqual(mixed[0].refIds, ['a', 'b'])
  // A screen change between them: two screens
  assert.equal(mixedRefIds([call(0, 'a'), call(3000, 'b')], [1500]).length, 0)
  // Logged a little after the second call still counts (native and JS lines flush apart)
  assert.equal(mixedRefIds([call(0, 'a'), call(3000, 'b')], [3300]).length, 0)
  // Too far apart, other apps, or a ref_id the log lost: no alert
  assert.equal(mixedRefIds([call(0, 'a'), call(SAME_SCREEN_MS + 1, 'b')], []).length, 0)
  assert.equal(mixedRefIds([call(0, 'a'), call(300, 'b', 'vn.momo.y')], []).length, 0)
  assert.equal(mixedRefIds([call(0, 'a'), call(300, '')], []).length, 0)
  // Same ref_id twice is fine
  assert.equal(mixedRefIds([call(0, 'a'), call(300, 'a')], []).length, 0)
})

test('Cornerstone: one tap that mounts blocks of two refIDs is one mount group, set off by that tap', () => {
  const L = (t: string, rest: string) => `2026-12-11 14:40:${t} GMT+07:00 WARNING ${rest}`
  const metric = (t: string, ref: string, block: string) => L(t, `[AppID: vn.momo.travel] [BuildNumber: 1] [5][miniapp-cnssdk-logger][INFO] package_version_metric | {"refId":"${ref}","packageVersion":"1.0.4","variant":"V5","blockId":"${block}"}`)
  const text = [
    L('59:292', '[Module: MoMoTracker] event: service_button_clicked | params: {screen_name=promotion, button_name=filter_airline, appId=vn.momo.travel}'),
    L('59:302', '[Module: MoMoTracker] event: auto_component_clicked | params: {app_id=vn.momo.travel, screen_name=Wrapper, component_name=TouchableOpacity}'),
    metric('59:331', 'OTAHome', 'OTAHome_block_7'),
    metric('59:332', 'AirLineMain', 'AirLineMain_block_1'),
    L('59:900', '[Module: HTTP] [Method: POST] [URL: https://m.mservice.io/cornerstone-portal-app/v1/app] [RequestPayload: --encrypted: false --body: {"ref_id":"AirLineMain","blockId":"AirLineMain_block_1","type":"HALF_BANNER"} --encryptedBody:  --header: {"app_code":"5.19.0"}]'),
    L('59:950', '[AppID: vn.momo.travel] [BuildNumber: 1] [6][miniapp-cnssdk-logger][INFO] View Success Response ::: requestId=abc ::: blockId=AirLineMain_block_1'),
  ].join('\n')
  const r = analyzeCornerstone(parseLog(text), {})
  assert.equal(r.mounts.length, 1)
  const g = r.mounts[0]
  assert.deepEqual(g.refIds, ['OTAHome', 'AirLineMain'])
  assert.equal(g.trigger?.kind, 'click')
  assert.equal(g.trigger?.label, 'filter_airline')
  assert.deepEqual(g.mounts.map(m => m.state), ['none', 'request'])
  assert.ok(r.insights.some(i => i.title.includes('1 lần bấm gắn block thuộc 2 refID')))
  // the tap also starts a new load, so the tab change is not "one screen, two ref_ids"
  assert.ok(!r.insights.some(i => i.title.includes('ref_id khác nhau')))
})

test('Flow: screens of one mini app in order, the tap that led to each, and where the user went next', () => {
  const L = (t: string, rest: string) => `2026-12-11 14:40:${t} GMT+07:00 INFO ${rest}`
  const T = (t: string, ev: string, params: string) => L(t, `[Module: MoMoTracker] event: ${ev} | params: {${params}}`)
  const text = [
    T('50:000', 'auto_screen_navigated', 'app_id=vn.momo.platform, screen_name=Home, pre_screen_name=null'),
    T('51:000', 'roothome_component_clicked', 'app_id=vn.momo.platform, service=landing_page_ota'),
    T('51:400', 'trail_start', 'app_id=vn.momo.travel, entry_point_app_id_trigger=vn.momo.platform'),
    T('52:000', 'auto_screen_navigated', 'app_id=vn.momo.travel, screen_name=HomeScreen, pre_screen_name=null'),
    T('53:000', 'auto_screen_displayed', 'app_id=vn.momo.travel, screen_name=HomeScreen, duration=1000'),
    T('55:000', 'service_button_clicked', 'app_id=vn.momo.travel, screen_name=HomeScreen, button_name=promotion'),
    T('55:050', 'auto_component_clicked', 'app_id=vn.momo.travel, screen_name=HomeScreen, component_name=TouchableOpacity'),
    T('55:600', 'auto_screen_navigated', 'app_id=vn.momo.travel, screen_name=Wrapper, pre_screen_name=HomeScreen'),
    T('57:000', 'service_button_clicked', 'app_id=vn.momo.travel, screen_name=promotion, button_name=filter_airline'),
    T('59:000', 'auto_screen_navigated', 'app_id=vn.momo.helpcenter, screen_name=Feedback, pre_screen_name=Wrapper'),
  ].join('\n')
  const parsed = parseLog(text)
  const visits = buildFlows(parsed, analyzeCornerstone(parsed, {}), {}, 'vn.momo.travel')
  assert.equal(visits.length, 1)
  const v = visits[0]
  assert.deepEqual(v.screens.map(s => s.name), ['HomeScreen', 'Wrapper'])
  assert.equal(v.from?.appId, 'vn.momo.platform')
  assert.equal(v.from?.tap, 'landing_page_ota')
  assert.equal(v.to?.appId, 'vn.momo.helpcenter')
  assert.equal(v.edges[1].via, 'bấm promotion')
  // the two events of one tap count once, with the telling label
  assert.equal(v.screens[0].clickCount, 1)
  assert.equal(v.screens[0].shownMs, 1000)
  assert.deepEqual(v.screens[1].steps.map(s => s.kind), ['enter', 'click', 'leave'])
})

test('Flow: the whole session lists every app\'s screens, and the overview journey counts tracker opens', () => {
  const L = (t: string, rest: string) => `2026-12-11 14:40:${t} GMT+07:00 INFO ${rest}`
  const T = (t: string, ev: string, params: string) => L(t, `[Module: MoMoTracker] event: ${ev} | params: {${params}}`)
  const text = [
    T('50:000', 'auto_screen_navigated', 'app_id=vn.momo.platform, screen_name=Home, pre_screen_name=null'),
    T('50:500', 'trail_start', 'app_id=vn.momo.appx'),
    T('51:000', 'roothome_component_clicked', 'app_id=vn.momo.platform, service=landing_page_ota'),
    T('51:400', 'trail_start', 'app_id=vn.momo.travel'),
    T('52:000', 'auto_screen_navigated', 'app_id=vn.momo.travel, screen_name=HomeScreen, pre_screen_name=null'),
    T('55:000', 'service_button_clicked', 'app_id=vn.momo.travel, button_name=promotion'),
    T('55:600', 'auto_screen_navigated', 'app_id=vn.momo.travel, screen_name=Wrapper, pre_screen_name=HomeScreen'),
    T('59:000', 'auto_screen_navigated', 'app_id=vn.momo.helpcenter, screen_name=Feedback, pre_screen_name=Wrapper'),
  ].join('\n')
  const parsed = parseLog(text)
  const v = buildSessionFlow(parsed, analyzeCornerstone(parsed, {}), {})!
  assert.deepEqual(v.screens.map(s => `${s.appId.slice(8)}/${s.name}`), ['platform/Home', 'travel/HomeScreen', 'travel/Wrapper', 'helpcenter/Feedback'])
  assert.deepEqual(v.edges.slice(1).map(e => e.via), ['bấm landing_page_ota', 'bấm promotion', 'tự chuyển'])
  // appx trail without a screen is background; travel's is a real open
  const journey = analyzeLog(parsed).journey
  assert.deepEqual(journey.filter(s => s.type === 'open').map(s => s.appId), ['vn.momo.travel'])
  assert.equal(journey.filter(s => s.type === 'screen').length, 4)
})

test('Flow: coming back to a mini app without a new open line is its own visit; the open line can come after the first screen', () => {
  const T = (t: string, ev: string, params: string) => `2026-12-11 14:${t} GMT+07:00 INFO [Module: MoMoTracker] event: ${ev} | params: {${params}}`
  const text = [
    T('40:51:400', 'trail_start', 'app_id=vn.momo.travel'),
    T('40:52:000', 'auto_screen_navigated', 'app_id=vn.momo.travel, screen_name=HomeScreen'),
    T('41:10:000', 'auto_screen_navigated', 'app_id=vn.momo.helpcenter, screen_name=Feedback'),
    T('43:34:000', 'auto_screen_navigated', 'app_id=vn.momo.travel, screen_name=Wrapper'),
    T('44:00:000', 'auto_screen_navigated', 'app_id=vn.momo.platform, screen_name=Home'),
    // the screen is logged before the open line
    T('50:50:210', 'auto_screen_navigated', 'app_id=vn.momo.travel, screen_name=WrapperScreen'),
    T('50:50:639', 'trail_start', 'app_id=vn.momo.travel'),
    T('50:54:000', 'auto_screen_navigated', 'app_id=vn.momo.travel, screen_name=ServiceScreen'),
  ].join('\n')
  const parsed = parseLog(text)
  const visits = buildFlows(parsed, analyzeCornerstone(parsed, {}), {}, 'vn.momo.travel')
  assert.deepEqual(visits.map(v => v.screens.map(s => s.name)), [['HomeScreen'], ['Wrapper'], ['WrapperScreen', 'ServiceScreen']])
  assert.equal(visits[1].from?.appId, 'vn.momo.helpcenter')
})

test('Flow: before feedback runs from the last MoMo Home to the feedback screen that was sent', () => {
  const T = (t: string, app: string, screen: string) => `2026-12-11 14:${t} GMT+07:00 INFO [Module: MoMoTracker] event: auto_screen_navigated | params: {app_id=vn.momo.${app}, screen_name=${screen}}`
  const text = [
    T('39:00:000', 'appx', 'MyWallet'),
    T('40:00:000', 'platform', 'Home'),
    T('40:10:000', 'travel', 'HomeScreen'),
    T('40:20:000', 'travel', 'Wrapper'),
    T('41:10:000', 'helpcenter', 'Feedback'),
    T('41:12:000', 'compose-global', 'feedback'),
    T('42:00:000', 'platform', 'Home'),
    T('43:00:000', 'appx', 'DiscoverySearch'),
    T('44:00:000', 'helpcenter', 'Feedback'),
  ].join('\n')
  const parsed = parseLog(text)
  const session = buildSessionFlow(parsed, analyzeCornerstone(parsed, {}), {})!
  // sent from the first feedback screen
  const sent = parsed.entries[5].time + 5000
  const lead = beforeFeedback(session, sent)!
  assert.deepEqual(lead.screens.map(s => s.name), ['Home', 'HomeScreen', 'Wrapper', 'Feedback', 'feedback'])
  assert.equal(lead.edges[0].via, '')
  // unknown send time: the last feedback screen
  assert.deepEqual(beforeFeedback(session)!.screens.map(s => s.name), ['Home', 'DiscoverySearch', 'Feedback'])
})
