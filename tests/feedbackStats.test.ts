import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appKey, parseEnv, parseListQuery, parseTeamKey, parseTeamList, parseTeams, projectConfigTeams, projectTeamApps, safeIcon } from '../src/lib/webadmin/feedbackProxy'
import { errorCode, errorLabel, isAutoError, summarize } from '../src/lib/webadmin/feedbackStats'
import { feedbackListLink, readListLink } from '../src/lib/webadmin/client'

test('error code is read from the start of an auto error, in display and search form', () => {
  assert.deepEqual(errorCode('413 - P14 - Load bundle failed by timeout 60000ms'), { code: '413 · P14', search: '413 - P14', rest: 'Load bundle failed by timeout 60000ms' })
  assert.equal(errorCode('đã đăng nhập mà vẫn báo lỗi 413 - P14'), null)
  assert.equal(errorCode(''), null)
})

test('error label masks ids, paths and numbers and stops before details', () => {
  assert.equal(errorLabel('Load RNParentExecutor bundle failed by timeout 60000ms {deploymentTarget=1, cdnUrl=x}'), 'Load RNParentExecutor bundle failed by timeout #ms')
  assert.equal(
    errorLabel('Cannot unzip /var/mobile/Containers/Data/Application/19C09E3C-398C-4106-AA0C-1F7739A2C2B8/Library/x.zip: no space'),
    'Cannot unzip …',
  )
  assert.ok(errorLabel('x'.repeat(200)).length <= 80)
})

test('summarize splits auto errors from user text and groups by code', () => {
  const rows = [
    { source: 'background', text: '413 - P14 - Load bundle failed by timeout 60000ms', miniAppId: 'vn.momo.platform' },
    { source: 'background', text: '413 - P14 - Load bundle failed by timeout 30000ms', miniAppId: 'vn.momo.platform' },
    { source: 'background', text: '223 - M03 - Execute bundle bridge mode 2 failed', miniAppId: 'promotionhub' },
    { source: 'background', text: '', miniAppId: '' },
    { source: 'feedback', text: 'không nạp được tiền', miniAppId: 'vn.momo.platform' },
  ]
  const s = summarize(rows)
  assert.equal(s.counted, 5)
  assert.equal(s.auto, 4)
  assert.equal(s.user, 1)
  assert.equal(s.autoWithoutCode, 1)
  assert.deepEqual(s.groups.map(g => [g.code, g.count, g.variants]), [['413 · P14', 2, 1], ['223 · M03', 1, 1]])
  assert.equal(s.groups[0].label, 'Load bundle failed by timeout #ms')
  assert.deepEqual(s.apps, [{ appId: 'vn.momo.platform', count: 3 }, { appId: 'promotionhub', count: 1 }])
})

test('teams are read from the `webadmin team` table', () => {
  const table = [
    '🏢 Your Available Teams',
    '┌──────────┬───────────────┬────────────────┬───────────┐',
    '│ Status   │ Key           │ Name           │ Role      │',
    '├──────────┼───────────────┼────────────────┼───────────┤',
    '│ → Active │ discovery     │ Discovery      │ admin     │',
    '│          │ dls_ota       │ DLS  OTA       │ developer │',
    '└──────────┴───────────────┴────────────────┴───────────┘',
  ].join('\n')
  assert.deepEqual(parseTeams(table), [
    { key: 'discovery', name: 'Discovery', role: 'admin', icon: '', active: true },
    { key: 'dls_ota', name: 'DLS OTA', role: 'developer', icon: '', active: false },
  ])
  assert.equal(parseTeamKey('ai_team'), 'ai_team')
  assert.equal(parseTeamKey('--cellTeam=x'), null)
  assert.equal(parseTeamKey('a b'), null)
})

test('team apps keep only the appId; tokens never leave the proxy', () => {
  const json = { data: [{ appId: 'vn.momo.promotionhub', uploadToken: 'secret', gitAccessToken: 'secret' }, { appId: 'vn.momo.myvoucher' }, {}] }
  const apps = projectTeamApps(json)
  assert.deepEqual(apps, ['vn.momo.promotionhub', 'vn.momo.myvoucher'])
  assert.ok(!JSON.stringify(apps).includes('secret'))
  assert.equal(appKey('vn.momo.PromotionHub'), appKey('promotionhub'))
})

test('the list query carries valid teams and rejects a bad one', () => {
  const base = { env: 'production', from: '1797094800000', to: '1797181200000' }
  const ok = parseListQuery(new URLSearchParams({ ...base, teams: 'promotion,ai_team,promotion', source: 'background' }))
  assert.ok(ok.ok)
  assert.deepEqual(ok.ok && ok.teams, ['ai_team', 'promotion'])
  assert.deepEqual(ok.ok && ok.filterArgs, ['--source=background'])
  const none = parseListQuery(new URLSearchParams(base))
  assert.deepEqual(none.ok && none.teams, [])
  assert.deepEqual(parseTeamList(''), [])
  assert.equal(parseTeamList('promotion,--x'), null)
  const bad = parseListQuery(new URLSearchParams({ ...base, teams: '../x' }))
  assert.equal(bad.ok ? '' : bad.error, 'team_invalid')
})

test('the list query carries "written by a person" / "sent by the app", which only the proxy can filter', () => {
  const base = { env: 'production', from: '1797094800000', to: '1797181200000' }
  const user = parseListQuery(new URLSearchParams({ ...base, kind: 'user' }))
  assert.equal(user.ok && user.kind, 'user')
  const none = parseListQuery(new URLSearchParams(base))
  assert.equal(none.ok && none.kind, null)
  const bad = parseListQuery(new URLSearchParams({ ...base, kind: 'all' }))
  assert.equal(bad.ok ? '' : bad.error, 'kind_invalid')
  assert.equal(isAutoError({ source: 'background', text: '' }), true)
  assert.equal(isAutoError({ source: '', text: '413 - P14 - Load bundle failed' }), true)
  assert.equal(isAutoError({ source: 'change_phone', text: 'không đổi được số' }), false)
})

test('a link from the home round-trips into the Log feedback filters', () => {
  const url = feedbackListLink({ env: 'production', range: '7d', teams: ['promotion', 'ai_team'], kind: 'auto', search: '413 - P14' })
  const link = readListLink(new URL(url, 'http://x').searchParams, parseEnv)
  assert.deepEqual(link, { env: 'production', range: '7d', teams: ['ai_team', 'promotion'], kind: 'auto', apps: [], source: '', search: '413 - P14' })
  assert.equal(readListLink(new URLSearchParams('env=production&range=month'), parseEnv), null)
})

test('teams saved by the CLI keep only key, name, role and a safe icon', () => {
  const config = {
    cellTeam: 'promotion',
    role: 'developer',
    environment: 'production',
    availableTeams: [
      { key: 'discovery', role: 'admin', firestoreId: 'x1', icon: 'https://img.mservice.com.vn/momo_app_v2/img/Mini_app_02@3x.png', name: 'Discovery' },
      { key: 'promotion', role: 'developer', firestoreId: 'x2', icon: 'http://img.mservice.com.vn/a.png', name: 'Promotion' },
      { key: 'dls_ota', role: 'developer', icon: 'https://evil.example/a.png', name: 'DLS  OTA' },
      { key: '--bad', name: 'Bad' },
    ],
  }
  assert.deepEqual(projectConfigTeams(config), [
    { key: 'discovery', name: 'Discovery', role: 'admin', icon: 'https://img.mservice.com.vn/momo_app_v2/img/Mini_app_02@3x.png', active: false },
    { key: 'promotion', name: 'Promotion', role: 'developer', icon: '', active: true },
    { key: 'dls_ota', name: 'DLS OTA', role: 'developer', icon: '', active: false },
  ])
  assert.deepEqual(projectConfigTeams({}), [])
  assert.equal(safeIcon('https://user:pw@img.mservice.com.vn/a.png'), '')
  assert.equal(safeIcon('javascript:alert(1)'), '')
})
