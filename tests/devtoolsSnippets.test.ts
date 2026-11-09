import { test } from 'node:test'
import assert from 'node:assert/strict'
import { composeColor, emptyInput, exampleInput, generateSnippets, getWarnings, parseExtParams, styleEdges } from '../src/lib/devtools/snippets'

const warn = (input: ReturnType<typeof emptyInput>, text: RegExp) => getWarnings(input).filter(w => text.test(w.text))

test('example input produces the documented minimal snippets', () => {
  const s = generateSnippets(exampleInput())
  assert.match(s.rn, /refId: 'AllServiceScreen'/)
  assert.match(s.rn, /"@momo-platform\/cornerstone-native": "cns"/)
  assert.match(s.rn, /res\?\.requestId/)
  assert.doesNotMatch(s.rn, /durationMs/)
  assert.match(s.ios, /^import SwiftUI\nimport NativeWidget/)
  assert.match(s.rn, /blockId: 'AllServiceScreen_Default_block_1'/)
  assert.doesNotMatch(s.rn, /TemplateWidgetType[,.]/)
  assert.match(s.android, /"ref_id" to "AllServiceScreen"/)
  assert.match(s.android, /"service_id" to "Default"/)
  assert.match(s.ios, /"refId": "AllServiceScreen"/)
  assert.match(s.ios, /"service_id": "Default"/)
  assert.doesNotMatch(s.ios, /"serviceId"/)
  assert.match(s.kmm, /CornerStoneProviders\.providerCornerStoneView\(/)
  assert.match(s.kmm, /CornerStoneParams\(extra = extra\)/)
})

test('RN: type uses the enum, nativeUIConfig and styleContainer go to the right level', () => {
  const input = { ...exampleInput(), type: 'MASTHEAD_BANNER' as const, isShowSkeleton: true, nativeUIConfig: { cornerRadius: 12, widgetUIBackground: '#FFFF00', spacing: 8 }, styleContainer: { marginHorizontal: 12 } }
  const rn = generateSnippets(input).rn
  assert.match(rn, /import \{ CornerStoneWidget, TemplateWidgetType \}/)
  assert.match(rn, /type: TemplateWidgetType\.MASTHEAD_BANNER/)
  assert.match(rn, /isShowSkeleton: true/)
  assert.match(rn, /nativeUIConfig: \{\n\s+cornerRadius: 12,\n\s+widgetUIBackground: '#FFFF00',\n\s+spacing: 8,/)
  assert.match(rn, /styleContainer=\{\{\n\s+marginHorizontal: 12,/)
  const params = rn.slice(rn.indexOf('params={{'), rn.indexOf('}}\n  styleContainer'))
  assert.doesNotMatch(params, /styleContainer|marginHorizontal/)
})

test('native: key names differ per platform and the value is the lowercase enum string', () => {
  const input = { ...exampleInput(), type: 'FLOATING_ICON' as const, showFloatingIcon: true, itemSpacing: 8, fromTabMe: true, nativeUIConfig: { cornerRadius: 6, widgetUIBackground: '', spacing: 4 } }
  const s = generateSnippets(input)
  assert.match(s.android, /"type" to "floating_icon"/)
  assert.doesNotMatch(s.android, /"refId"|itemSpacing|fromTabMe/)
  assert.match(s.android, /"nativeUIConfig" to mapOf\(\n\s+"cornerRadius" to 6,\n\s+"spacing" to 4,/)
  assert.match(s.ios, /"itemSpacing": CGFloat\(8\)/)
  assert.match(s.ios, /"cornerRadius": CGFloat\(6\)/)
  assert.match(s.ios, /"spacing": CGFloat\(4\)/)
  assert.match(s.ios, /"fromTabMe": true/)
  assert.doesNotMatch(s.ios, /"ref_id"/)
})

test('strings are escaped per language', () => {
  const input = { ...exampleInput(), refId: 'a"b$c\\d', defaultImage: "it's" }
  const s = generateSnippets(input)
  assert.match(s.android, /"ref_id" to "a\\"b\\\$c\\\\d"/)
  assert.match(s.rn, /defaultImage: 'it\\'s'/)
  assert.match(s.ios, /"refId": "a\\"b\$c\\\\d"/)
})

test('KMM: key(blockId) wrapper, extra fields, extParams, background', () => {
  const input = { ...exampleInput(), extParamsJson: '{"tid":"123","n":2,"ok":true}', itemSpacing: 12, useMockData: true, shouldKeepCacheForSession: true, backgroundColor: '#ffffff' }
  const kmm = generateSnippets(input).kmm
  assert.match(kmm, /key\(blockId\) \{/)
  assert.match(kmm, /remember\(blockId\)/)
  assert.match(kmm, /blockId = blockId,/)
  assert.match(kmm, /extParams = mapOf\("tid" to "123", "n" to 2, "ok" to true\)/)
  assert.match(kmm, /itemSpacing = 12/)
  assert.match(kmm, /useMockData = true/)
  assert.match(kmm, /shouldKeepCacheForSession = true/)
  assert.match(kmm, /backgroundColor = Color\(0xFFFFFFFF\)/)
  assert.match(kmm, /import androidx\.compose\.ui\.graphics\.Color/)
})

test('KMM without blockId has no key wrapper', () => {
  const kmm = generateSnippets({ ...emptyInput(), refId: 'R' }).kmm
  assert.doesNotMatch(kmm, /key\(/)
  assert.doesNotMatch(kmm, /blockId =/)
})

test('warnings: missing refId, empty blockId per platform', () => {
  assert.equal(warn(emptyInput(), /Thiếu refId/)[0].level, 'error')
  const blockWarn = warn({ ...emptyInput(), refId: 'R' }, /blockId đang trống/)
  assert.deepEqual(blockWarn.map(w => w.platforms[0]), ['rn', 'android', 'ios', 'kmm'])
  assert.match(blockWarn[1].text, /Android lấy blockId = ref_id/)
  assert.match(blockWarn[2].text, /HomeScreen_HomeNative_block_0/)
  assert.match(blockWarn[3].text, /KMM Android truyền ""/)
  assert.equal(warn({ ...exampleInput() }, /blockId đang trống/).length, 0)
  assert.equal(warn({ ...emptyInput(), refId: 'R', showFloatingIcon: true }, /blockId đang trống/).length, 0)
})

test('warnings: styleContainer trap names the edges that become 0', () => {
  const one = warn({ ...exampleInput(), styleContainer: { marginTop: 100 } }, /Bẫy styleContainer/)
  assert.equal(one.length, 1)
  assert.deepEqual(one[0].platforms, ['rn'])
  assert.match(one[0].text, /bottom, left, right/)
  assert.doesNotMatch(one[0].text, /: top/)
  const horizontal = warn({ ...exampleInput(), styleContainer: { marginHorizontal: 12 } }, /Bẫy styleContainer/)
  assert.match(horizontal[0].text, /top, bottom/)
  assert.equal(warn({ ...exampleInput(), styleContainer: { marginHorizontal: 12, paddingVertical: 4 } }, /đủ bốn cạnh/).length, 1)
  assert.equal(warn(exampleInput(), /styleContainer/).length, 0)
})

test('styleEdges sums margin and padding per edge', () => {
  const e = styleEdges({ marginTop: 10, paddingTop: 5, marginHorizontal: 12, paddingLeft: 4 })
  assert.deepEqual([e.top.sum, e.left.sum, e.right.sum, e.bottom.defined], [15, 16, 12, false])
})

test('warnings: KMM hints are always shown, key(blockId) hint depends on blockId', () => {
  const w = getWarnings(exampleInput())
  assert.ok(w.some(x => x.platforms[0] === 'kmm' && /onUpdateData/.test(x.text)))
  assert.ok(w.some(x => /key\(blockId\)/.test(x.text)))
})

test('extParams parsing and masthead hint', () => {
  assert.equal(parseExtParams('').ok, true)
  assert.equal(parseExtParams('[1]').ok, false)
  assert.equal(parseExtParams('{"a":{"b":1}}').ok, false)
  assert.equal(parseExtParams('nope').ok, false)
  assert.equal(warn({ ...exampleInput(), extParamsJson: 'nope' }, /không phải JSON/)[0].level, 'error')
  assert.equal(warn({ ...exampleInput(), type: 'MASTHEAD_BANNER' }, /defaultImage/).length, 1)
  assert.equal(composeColor('#12'), null)
  assert.equal(composeColor('80ff00ff'), 'Color(0x80FF00FF)')
})

test('T2 corrections: native extParams, CGFloat note, KMM-ignored params, iOS-only params, handler note', () => {
  const input = { ...exampleInput(), extParamsJson: '{"tid":"123"}', isShowSkeleton: true, itemSpacing: 8, fromTabMe: true, useMockData: true, shouldKeepCacheForSession: true, nativeUIConfig: { cornerRadius: 12, widgetUIBackground: '', spacing: 8 } }
  const s = generateSnippets(input)
  assert.match(s.android, /"extParams" to "\{\\"tid\\":\\"123\\"\}"/)
  assert.match(s.ios, /"extParams": "\{\\"tid\\":\\"123\\"\}"/)
  assert.doesNotMatch(s.rn, /extParams/)
  const w = getWarnings(input)
  const on = (platform: string, text: RegExp) => w.some(x => x.platforms.includes(platform as never) && text.test(x.text))
  assert.ok(on('ios', /CGFloat/))
  assert.ok(on('kmm', /không truyền được: isShowSkeleton, nativeUIConfig/))
  assert.ok(on('android', /itemSpacing không có tác dụng/))
  assert.ok(on('android', /fromTabMe, useMockData chỉ có tác dụng trên iOS/))
  assert.ok(on('kmm', /shouldKeepCacheForSession chỉ có tác dụng trên iOS/))
  assert.ok(on('android', /onRequestCornerStone/) && on('ios', /onRequestCornerStone/))
  assert.ok(!on('kmm', /onRequestCornerStone/))
  assert.ok(on('rn', /extParams không có trong CornerStoneWidget/))
  assert.match(s.android, /onRequestCornerStone/)
})

test('useMockData is never emitted unless ticked, then with a test-only comment and a red warning', () => {
  const base = exampleInput()
  const off = generateSnippets(base)
  for (const code of [off.rn, off.android, off.ios, off.kmm]) assert.doesNotMatch(code, /useMockData/)
  assert.equal(getWarnings(base).filter(w => w.level === 'error').length, 0)

  const on = { ...base, useMockData: true }
  const s = generateSnippets(on)
  assert.match(s.ios, /"useMockData": true, \/\/ CHỈ DÙNG KHI TEST — tắt trước khi release/)
  assert.match(s.kmm, /useMockData = true, \/\/ CHỈ DÙNG KHI TEST — tắt trước khi release/)
  assert.doesNotMatch(s.android, /useMockData/)
  assert.doesNotMatch(s.rn, /useMockData/)
  const reds = getWarnings(on).filter(w => w.level === 'error' && /useMockData/.test(w.text))
  assert.deepEqual(reds[0].platforms, ['ios', 'kmm'])
})

test('fromMiniApp and fromTabMe are real Booleans, never strings; false is not emitted', () => {
  const s = generateSnippets({ ...exampleInput(), fromMiniApp: true, fromTabMe: true })
  assert.match(s.android, /"fromMiniApp" to true,/)
  assert.match(s.ios, /"fromMiniApp": true,/)
  assert.match(s.ios, /"fromTabMe": true,/)
  for (const code of [s.android, s.ios]) assert.doesNotMatch(code, /"(true|false)"|: "true|to "true/)
  const off = generateSnippets(exampleInput())
  assert.doesNotMatch(off.android + off.ios, /fromMiniApp|fromTabMe/)
})

test('RN showFloatingIcon drops styleContainer, heightInt, isShowSkeleton and blockId and sets FLOATING_ICON', () => {
  const rn = generateSnippets({ ...exampleInput(), showFloatingIcon: true, isShowSkeleton: true, heightInt: 100, styleContainer: { marginTop: 8 } }).rn
  assert.match(rn, /type: TemplateWidgetType\.FLOATING_ICON/)
  assert.match(rn, /showFloatingIcon: true/)
  assert.doesNotMatch(rn, /blockId:|heightInt|isShowSkeleton|styleContainer|marginTop/)
})

test('RN masthead adds the MastheadHeaderBanner variant with the same props', () => {
  const rn = generateSnippets({ ...exampleInput(), type: 'MASTHEAD_BANNER', defaultImage: 'u', styleContainer: { marginTop: 8 } }).rn
  assert.match(rn, /import \{ MastheadHeaderBanner, TemplateWidgetType \}/)
  assert.match(rn, /<MastheadHeaderBanner\n\s+headerHeight=\{headerHeight\}/)
  assert.equal((rn.match(/type: TemplateWidgetType\.MASTHEAD_BANNER/g) ?? []).length, 2)
  assert.doesNotMatch(generateSnippets(exampleInput()).rn, /MastheadHeaderBanner/)
})

test('RN extra warnings: V4 fallback, undetected build, first load only', () => {
  const w = getWarnings(exampleInput()).filter(x => x.platforms.includes('rn')).map(x => x.text).join('\n')
  assert.match(w, /V4 \(@momo-platform\/widget\)/)
  assert.match(w, /Không đọc được build number/)
  assert.match(w, /lần onLoaded đầu tiên/)
  assert.match(getWarnings({ ...exampleInput(), blockId: '' }).find(x => x.platforms[0] === 'rn' && /blockId đang trống/.test(x.text))!.text, /iOS, blockId trống hoặc không khớp chắc chắn.*Android thường/)
})
