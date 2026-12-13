import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aggregateScan, multiRefGroups, scanAppKey, triggerText, type ScanLogResult } from '../src/lib/feedbackLog/refScan'
import { parseScanList, projectAllApps, projectDetail, safeAppIcon, safeCdnUrl, scanAppIds } from '../src/lib/webadmin/feedbackProxy'
import { feedbackListLink, rangeBounds, rangeProblem, rangeText, readListLink } from '../src/lib/webadmin/client'
import { parseEnv } from '../src/lib/webadmin/feedbackProxy'
import type { CnsMountGroup, CnsReport } from '../src/lib/feedbackLog/cornerstone'

const mount = (refId: string, blockId: string, state: 'request' | 'response' | 'none') =>
  ({ refId, blockId, packageVersion: '1.0.4-cns.rc.16.1', variant: 'V5', entry: 1, state })

test('only mount groups with two different refIDs are kept, reduced to ids', () => {
  const mounts: CnsMountGroup[] = [
    { id: 'a', time: 1, clock: '', appId: 'vn.momo.travel', service: 'travel', refIds: ['OTAHome', 'AirLineMain'], mounts: [mount('OTAHome', 'OTAHome_block_7', 'none'), mount('AirLineMain', 'AirLineMain_block_1', 'request')], trigger: { kind: 'click', label: 'filter_airline', entry: 0, gapMs: 40 } },
    { id: 'b', time: 2, clock: '', appId: 'vn.momo.travel', service: 'travel', refIds: ['OTAHome', 'OTAHome'], mounts: [mount('OTAHome', 'OTAHome_block_1', 'request'), mount('OTAHome', 'OTAHome_block_2', 'none')] },
  ]
  const groups = multiRefGroups({ mounts } as unknown as CnsReport)
  assert.equal(groups.length, 1)
  assert.deepEqual(groups[0], {
    appId: 'vn.momo.travel', refIds: ['OTAHome', 'AirLineMain'],
    blocks: [{ refId: 'OTAHome', blockId: 'OTAHome_block_7', state: 'none' }, { refId: 'AirLineMain', blockId: 'AirLineMain_block_1', state: 'request' }],
    trigger: { kind: 'click', label: 'filter_airline' }, packages: ['1.0.4-cns.rc.16.1'],
  })
})

test('scan results add up per app and per refID set, whatever the order or app id spelling', () => {
  const g = (appId: string, refIds: string[], trigger: ScanLogResult['groups'][number]['trigger'], states: Array<'request' | 'none'>) =>
    ({ appId, refIds, trigger, packages: ['p1'], blocks: refIds.map((refId, i) => ({ refId, blockId: `${refId}_block_1`, state: states[i] })) })
  const results: ScanLogResult[] = [
    { autoId: '1', feedbackApp: 'vn.momo.travel', mounts: 5, groups: [
      g('vn.momo.travel', ['OTAHome', 'AirLineMain'], { kind: 'click', label: 'filter_airline' }, ['none', 'request']),
      g('travel', ['AirLineMain', 'OTAHome'], { kind: 'click', label: 'filter_airline' }, ['request', 'none']),
    ] },
    { autoId: '2', feedbackApp: 'vn.momo.travel', mounts: 3, groups: [
      g('vn.momo.travel', ['OTAHome', 'AirLineMain'], null, ['none', 'request']),
      g('vn.momo.travel', ['OTAHome', 'TrainTicket'], { kind: 'click', label: 'filter_train' }, ['none', 'request']),
      g('vn.momo.experiences', ['OTAHome', 'XRevampScreen'], { kind: 'screen', label: 'Home' }, ['none', 'request']),
    ] },
    { autoId: '3', feedbackApp: 'vn.momo.travel', mounts: 0, groups: [] },
  ]
  const apps = aggregateScan(results)
  assert.deepEqual(apps.map(a => [a.appKey, a.count, a.logs]), [['travel', 4, ['1', '2']], ['experiences', 1, ['2']]])
  const first = apps[0].sets[0]
  assert.deepEqual(first.refIds, ['AirLineMain', 'OTAHome'])
  assert.equal(first.count, 3)
  assert.deepEqual(first.logs, ['1', '2'])
  assert.deepEqual(first.triggers, [{ text: 'Bấm filter_airline', count: 2 }, { text: 'Không rõ lần bấm', count: 1 }])
  assert.deepEqual(first.states, [{ refId: 'AirLineMain', state: 'request' }, { refId: 'OTAHome', state: 'none' }])
  assert.equal(triggerText({ kind: 'screen', label: 'Home' }), 'Vào Home')
  assert.equal(scanAppKey(' VN.MOMO.Travel '), 'travel')
})

test('the scan list takes up to 200 safe app ids and asks for both id spellings', () => {
  const base = { env: 'production', from: '1797094800000', to: '1797181200000' }
  const ok = parseScanList(new URLSearchParams({ ...base, apps: 'travel, vn.momo.travel,Experiences' }))
  assert.ok(ok.ok)
  assert.deepEqual(ok.ok && ok.apps, ['travel', 'experiences'])
  assert.equal(parseScanList(new URLSearchParams(base)).ok, false)
  assert.equal(parseScanList(new URLSearchParams({ ...base, apps: 'travel;rm -rf' })).ok, false)
  assert.equal(parseScanList(new URLSearchParams({ ...base, apps: Array.from({ length: 201 }, (_, i) => `a${i}`).join(',') })).ok, false)
  assert.deepEqual(scanAppIds('travel'), ['vn.momo.travel', 'travel'])
  assert.deepEqual(scanAppIds('web.shop'), ['vn.momo.web.shop', 'web.shop'])
})

test('feedback screenshots keep only https links on momocdn.net', () => {
  assert.equal(safeCdnUrl('https://sa.momocdn.net/a/b.jpg'), 'https://sa.momocdn.net/a/b.jpg')
  assert.equal(safeCdnUrl('http://sa.momocdn.net/a.jpg'), null)
  assert.equal(safeCdnUrl('https://evil.example/momocdn.net.jpg'), null)
  assert.equal(safeCdnUrl('https://u:p@sa.momocdn.net/a.jpg'), null)
  const detail = projectDetail({ data: { auto_gen_id: 7, image_urls: ['https://sa.momocdn.net/1.jpg', 'javascript:alert(1)', 'https://x.example/2.jpg'] } })
  assert.deepEqual(detail.images, ['https://sa.momocdn.net/1.jpg'])
  assert.deepEqual(projectDetail({ data: {} }).images, [])
})

test('the app list keeps id, name, team and a safe icon, never the tokens', () => {
  const apps = projectAllApps({ data: [
    { appId: 'vn.momo.travel', appName: 'travel  app', cellTeam: 'dls_ota', icon: 'https://static.momocdn.net/a.png', uploadToken: 'x', gitAccessToken: 'y' },
    { appId: 'vn.momo.web.shop', appName: null, cellTeam: null, icon: 'https://evil.example/a.png' },
    { appId: 'vn.momo.travel', appName: 'dup' },
    { appId: '', appName: 'no id' },
  ] })
  assert.deepEqual(apps, [
    { key: 'travel', appId: 'vn.momo.travel', name: 'travel app', team: 'dls_ota', icon: 'https://static.momocdn.net/a.png' },
    { key: 'web.shop', appId: 'vn.momo.web.shop', name: '', team: '', icon: '' },
  ])
  assert.ok(!JSON.stringify(apps).includes('Token'))
  assert.equal(safeAppIcon('http://static.momocdn.net/a.png'), '')
})

test('a custom range is checked, bounded and carried by list links', () => {
  const today = '2026-12-13'
  assert.equal(rangeProblem({ preset: 'custom', fromDay: '2026-12-10', toDay: '2026-12-01' }, today), 'Ngày bắt đầu phải trước ngày kết thúc.')
  assert.equal(rangeProblem({ preset: 'custom', fromDay: '2026-11-01', toDay: '2026-12-13' }, today), 'Chọn tối đa 31 ngày.')
  assert.equal(rangeProblem({ preset: 'custom', fromDay: '2026-12-10', toDay: '2026-12-14' }, today), 'Chưa tới ngày kết thúc.')
  const c = { preset: 'custom' as const, fromDay: '2026-12-01', toDay: '2026-12-07' }
  assert.equal(rangeProblem(c, today), '')
  assert.deepEqual(rangeBounds(c, today), { from: Date.parse('2026-12-01T00:00:00+07:00'), to: Date.parse('2026-12-08T00:00:00+07:00') })
  assert.equal(rangeText(c), '01/12 – 07/12')
  const url = feedbackListLink({ env: 'production', range: 'custom', fromDay: c.fromDay, toDay: c.toDay, kind: 'user' })
  const link = readListLink(new URL(url, 'http://x').searchParams, parseEnv)
  assert.equal(link?.range, 'custom')
  assert.equal(link?.fromDay, '2026-12-01')
  assert.equal(link?.toDay, '2026-12-07')
  assert.equal(readListLink(new URLSearchParams({ env: 'production', range: 'custom' }), parseEnv), null)
})
