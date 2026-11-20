import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  NOTES_MAX_LENGTH,
  buildNotesPatch,
  draftFromVersion,
  findVersion,
  extractDocTitle,
  firstSentence,
  friendlySaveError,
  listSummary,
  realChangelog,
  parsePatchResponse,
  parseVersionsResponse,
  replaceVersion,
  validateDraft,
  versionNotesUrl,
} from '../src/lib/packageVersions'
import type { PackageVersion } from '../src/lib/packageVersions'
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

test('old API rows (no release notes fields) parse with notes as null', () => {
  const [row] = parseVersionsResponse(200, ok, 'x').versions
  assert.equal(row.release_type, null)
  assert.equal(row.summary, null)
  assert.equal(row.service_action, null)
  assert.equal(row.notes_updated_at, null)
  assert.equal(row.notes_updated_by, null)
  assert.equal(row.changelog, '')
})

test('release notes fields pass through; unknown release_type and blank text become null', () => {
  const body = {
    ...ok,
    versions: [
      { version: '1.1.0', release_date: '2026-11-10', changelog: '- a', created_at: '2026-11-10', release_type: 'hotfix', summary: '## Done', service_action: 'Nâng version', notes_updated_at: '2026-11-11T02:00:00Z', notes_updated_by: 'dev.a' },
      { version: '1.0.1', release_date: '2026-11-09', changelog: null, created_at: '2026-11-09', release_type: 'Feature', summary: '   ', service_action: null },
    ],
  }
  const [edited, odd] = parseVersionsResponse(200, body, 'x').versions
  assert.equal(edited.release_type, 'hotfix')
  assert.equal(edited.summary, '## Done')
  assert.equal(edited.service_action, 'Nâng version')
  assert.equal(edited.notes_updated_by, 'dev.a')
  assert.equal(odd.release_type, null)
  assert.equal(odd.summary, null)
  assert.equal(odd.changelog, '')
})

const row: PackageVersion = { version: '1.2.0', release_date: '2026-11-10', changelog: '- auto', created_at: '2026-11-10', release_type: null, summary: null, service_action: 'Old' }

test('buildNotesPatch sends only changed fields verbatim, clears with null, and adds updated_by only with a change', () => {
  assert.equal(buildNotesPatch(row, draftFromVersion(row), 'dev.a'), null)
  assert.deepEqual(buildNotesPatch(row, { release_type: 'feature', summary: '  ## Mới\n', service_action: 'Old' }, ' dev.a '), {
    release_type: 'feature', summary: '  ## Mới\n', updated_by: 'dev.a',
  })
  assert.deepEqual(buildNotesPatch(row, { release_type: null, summary: '', service_action: '  ' }), { service_action: null })
  assert.deepEqual(buildNotesPatch({ ...row, release_type: 'hotfix' }, { release_type: null, summary: '', service_action: 'Old' }, ''), { release_type: null })
})

test('buildNotesPatch never saves an untouched starter template', () => {
  const baseline = { release_type: null, summary: '## Tóm tắt\n', service_action: '## Các team cần làm gì\n' }
  assert.equal(buildNotesPatch(row, baseline, 'dev.a', baseline), null)
  assert.deepEqual(buildNotesPatch(row, { ...baseline, summary: '## Tóm tắt\n\nSửa lỗi\n' }, undefined, baseline), { summary: '## Tóm tắt\n\nSửa lỗi\n' })
  assert.deepEqual(buildNotesPatch(row, { ...baseline, release_type: 'hotfix' }, undefined, baseline), { release_type: 'hotfix' })
})

test('validateDraft enforces the per-field length limit', () => {
  assert.equal(validateDraft({ release_type: null, summary: 'ok', service_action: '' }), '')
  assert.match(validateDraft({ release_type: null, summary: 'x'.repeat(NOTES_MAX_LENGTH + 1), service_action: '' }), /Phần đầu tài liệu/)
  assert.match(validateDraft({ release_type: null, summary: '', service_action: 'x'.repeat(NOTES_MAX_LENGTH + 1) }), /Phần các team cần làm/)
})

test('parsePatchResponse returns the normalized row and surfaces API errors', () => {
  const updated = parsePatchResponse(200, { success: true, version: { ...row, release_type: 'feature', summary: 'S' } })
  assert.equal(updated.release_type, 'feature')
  assert.equal(updated.summary, 'S')
  assert.equal(parsePatchResponse(200, { success: true, data: row }).version, '1.2.0')
  assert.throws(() => parsePatchResponse(404, { success: false, error: 'Version not found' }), /Version not found/)
  assert.throws(() => parsePatchResponse(400, { success: false, error: 'release_type không hợp lệ' }), /release_type/)
  assert.throws(() => parsePatchResponse(500, null), /HTTP 500/)
  assert.throws(() => parsePatchResponse(200, { success: true }), /không trả về version/)
})

test('extractDocTitle takes the first # H1 outside code as the title and removes it from the body', () => {
  assert.deepEqual(extractDocTitle('# Bản **mới** `x`\n\n## Mục\n\nNội dung'), { title: 'Bản mới x', body: '## Mục\n\nNội dung' })
  assert.deepEqual(extractDocTitle('```bash\n# comment\n```\n# Thật'), { title: 'Thật', body: '```bash\n# comment\n```' })
  assert.deepEqual(extractDocTitle('## Chỉ có mục\n\nA'), { title: null, body: '## Chỉ có mục\n\nA' })
  assert.deepEqual(extractDocTitle(null), { title: null, body: '' })
})

test('firstSentence skips headings, code, tables and returns the first real sentence', () => {
  assert.equal(firstSentence('## Tóm tắt\n\nVersion này sửa lỗi A. API không đổi.\n'), 'Version này sửa lỗi A.')
  assert.equal(firstSentence('### Features\n\n- update `service_id` (abc)\n'), 'update service_id (abc)')
  assert.equal(firstSentence('```kotlin\nval a = 1\n```\n| A | B |\n| - | - |\n\n- [ ] Cập nhật **package.json** lên 2.0.0-rc.1'), 'Cập nhật package.json lên 2.0.0-rc.1')
  assert.equal(firstSentence('1. Bước một\n2.\n-\n- [x] Xong'), 'Bước một')
  assert.equal(firstSentence(null), '')
  const long = firstSentence('a'.repeat(300), 50)
  assert.equal(long.length, 50)
  assert.ok(long.endsWith('…'))
})

test('listSummary skips the H1 title and falls back to the auto changelog', () => {
  assert.equal(listSummary({ ...row, summary: '# Tiêu đề\n\n## Tóm tắt\n\nSửa lỗi crash. Thêm log.' }), 'Sửa lỗi crash.')
  assert.equal(listSummary(row), 'auto')
  assert.equal(listSummary({ ...row, changelog: '' }), '')
})

test('realChangelog treats the publish script placeholder "Release <version>" as no changelog', () => {
  const v = (version: string, changelog: string) => realChangelog({ version, changelog })
  assert.equal(v('1.2.0-rc.1', 'Release 1.2.0-rc.1'), '')
  assert.equal(v('1.2.0-rc.1', '  release v1.2.0-RC.1 \n'), '')
  assert.equal(v('1.2.0-rc.1', '## Release 1.2.0-rc.1'), '')
  assert.equal(v('v1.2.0', 'Release 1.2.0'), '')
  assert.equal(v('1.2.0', '   '), '')
  assert.equal(v('1.2.0', 'Release 1.1.9'), 'Release 1.1.9', 'another version is real text')
  assert.equal(v('1.2.0', 'Release 1.2.0\n\n- fix crash'), 'Release 1.2.0\n\n- fix crash')
  assert.equal(v('1.2.0', '### Features\n\n- a'), '### Features\n\n- a')
})

test('listSummary skips the placeholder changelog', () => {
  assert.equal(listSummary({ ...row, version: '1.2.0', changelog: 'Release 1.2.0' }), '')
})

test('friendlySaveError explains known backend errors and keeps the original text', () => {
  assert.match(friendlySaveError('Release notes storage is not initialized'), /migration.*\(Release notes storage is not initialized\)$/)
  assert.match(friendlySaveError('Version not found'), /chưa được script publish sync/)
  assert.match(friendlySaveError('summary is larger than 256 KB'), /256 KB/)
  assert.equal(friendlySaveError('Something else'), 'Something else')
})

test('findVersion and replaceVersion match the exact version string, including pre-releases', () => {
  const list = [row, { ...row, version: '1.1.0-caching.ios.1' }]
  assert.equal(findVersion(list, '1.1.0-caching.ios.1')?.version, '1.1.0-caching.ios.1')
  assert.equal(findVersion(list, '1.1.0'), null)
  assert.equal(findVersion(list, null), null)
  const replaced = replaceVersion(list, { ...row, release_date: '2026-11-10', changelog: 'other', summary: 'New', notes_updated_by: 'dev.a' })
  assert.equal(replaced[0].summary, 'New')
  assert.equal(replaced[0].notes_updated_by, 'dev.a')
  assert.equal(replaced[0].release_date, row.release_date, 'PATCH response must not reorder the list')
  assert.equal(replaced[0].changelog, row.changelog)
  assert.equal(replaced[1], list[1])
})

test('versionNotesUrl encodes the version segment', () => {
  assert.equal(versionNotesUrl('/api', 'momo-platform', 'native-widget', '1.1.0-caching.ios.1'), '/api/packages/momo-platform/native-widget/versions/1.1.0-caching.ios.1')
  assert.equal(versionNotesUrl('/api', 'momo-platform', 'x', '1.0.0+build.5'), '/api/packages/momo-platform/x/versions/1.0.0%2Bbuild.5')
})
