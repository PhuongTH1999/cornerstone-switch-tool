import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyVersions, buildPlan, compareVersion, diffPlan, parseArgs, validateManifest, writeChanges } from '../scripts/sync-native-widget'

const sduiManifest = `{
  "formatVersion": 2,
  "specVersion": "1.0.0",
  "components": [
    { "id": "text", "title": "text", "file": "components/text.md", "documentVersion": "1.0.0" },
    { "id": "pageIndicator", "title": "pageIndicator", "file": "components/page-indicator.md", "documentVersion": "1.0.0" }
  ]
}
`

const fixtureRoot = () => {
  const root = mkdtempSync(join(tmpdir(), 'sync-nw-'))
  mkdirSync(join(root, 'docs/sdui'), { recursive: true })
  writeFileSync(join(root, 'docs/sdui/manifest.json'), sduiManifest)
  return root
}

const nativeManifest = {
  formatVersion: 1,
  specVersion: '1.2.0',
  docs: [
    { id: 'sdui-spec', source: 'docs/sdui-spec.md', kind: 'spec' },
    { id: 'sdui-pageIndicator', source: 'docs/sdui/page-indicator.md', kind: 'component', documentVersion: '1.2.0' },
    { id: 'integration-flows', source: 'docs/integration-flows.md', kind: 'integration' },
    { id: 'integration-guide', source: 'docs/integration-guide.md', kind: 'integration' },
    { id: 'mystery', source: 'docs/mystery.md', kind: 'integration' },
  ],
}

const reader = (files: Record<string, string>) => (source: string) => {
  if (!(source in files)) throw new Error(`missing ${source}`)
  return files[source]
}

const files = {
  'docs/sync-manifest.json': JSON.stringify(nativeManifest),
  'docs/sdui-spec.md': '# spec',
  'docs/sdui/page-indicator.md': '# pi',
  'docs/integration-flows.md': '# flows',
  'docs/integration-guide.md': '# guide',
  'docs/mystery.md': '# ?',
}

test('plan maps ids to tool paths and skips unknown ids', () => {
  const plan = buildPlan(reader(files), fixtureRoot(), 'test')
  assert.deepEqual(plan.skipped, ['integration-flows', 'mystery'])
  assert.deepEqual(plan.files.map(f => f.targets), [
    ['docs/sdui/sdui-spec.md'],
    ['docs/sdui/components/page-indicator.md'],
    ['docs/integration/native-kmm.md', 'public/docs/native-kmm.md'],
  ])
})

test('missing manifest gives a clear error', () => {
  assert.throws(() => buildPlan(reader({}), fixtureRoot(), 'ref v1'), /Không tìm thấy docs\/sync-manifest\.json tại ref v1/)
})

test('listed source that cannot be read is an error', () => {
  const { 'docs/sdui-spec.md': _gone, ...rest } = files
  assert.throws(() => buildPlan(reader(rest), fixtureRoot(), 'test'), /sdui-spec/)
})

test('check detects drift, write fixes it, versions are updated in place', () => {
  const root = fixtureRoot()
  const plan = buildPlan(reader(files), root, 'test')
  const drift = diffPlan(plan, root).map(c => c.path)
  assert.ok(drift.includes('docs/sdui/sdui-spec.md'))
  assert.ok(drift.includes('docs/sdui/manifest.json'))

  writeChanges(diffPlan(plan, root), root)
  assert.deepEqual(diffPlan(buildPlan(reader(files), root, 'test'), root), [])

  const manifest = readFileSync(join(root, 'docs/sdui/manifest.json'), 'utf8')
  assert.match(manifest, /"specVersion": "1\.2\.0"/)
  assert.match(manifest, /"id": "pageIndicator".*"documentVersion": "1\.2\.0"/)
  assert.match(manifest, /"id": "text".*"documentVersion": "1\.0\.0"/)
})

test('applyVersions leaves other lines untouched', () => {
  const out = applyVersions(sduiManifest, undefined, new Map())
  assert.equal(out, sduiManifest)
})

test('manifest validation', () => {
  assert.throws(() => validateManifest({ formatVersion: 2, docs: [] }), /formatVersion/)
  assert.throws(() => validateManifest({ formatVersion: 1, docs: [{ id: 'a', source: '../x' }] }), /tương đối/)
  assert.throws(() => validateManifest({ formatVersion: 1, docs: [{ id: 'a', source: 'x' }, { id: 'a', source: 'y' }] }), /trùng/)
})

test('args need exactly one of --ref / --source', () => {
  assert.throws(() => parseArgs([]), /đúng một/)
  assert.throws(() => parseArgs(['--ref', 'v1', '--source', '.']), /đúng một/)
  assert.equal(parseArgs(['--ref', 'v1', '--check']).check, true)
})

const downgraded = {
  ...files,
  'docs/sync-manifest.json': JSON.stringify({
    ...nativeManifest,
    specVersion: '1.0.0',
    docs: [
      { id: 'sdui-spec', source: 'docs/sdui-spec.md', kind: 'spec', documentVersion: '1.0.0' },
      { id: 'integration-guide', source: 'docs/integration-guide.md', kind: 'integration' },
    ],
  }),
}

test('lower source version is flagged as downgrade; missing components are reported, not touched', () => {
  const root = fixtureRoot()
  const plan = buildPlan(reader(downgraded), root, 'test')
  assert.deepEqual(plan.downgrades, [])
  writeFileSync(join(root, 'docs/sdui/manifest.json'), sduiManifest.replace('"specVersion": "1.0.0"', '"specVersion": "1.1.1"'))
  const plan2 = buildPlan(reader(downgraded), root, 'test')
  assert.deepEqual(plan2.downgrades, ['sdui-spec: nguồn 1.0.0 < tool 1.1.1'])
  assert.deepEqual(plan2.missing, ['text', 'pageIndicator'])
  const paths = diffPlan(plan2, root).map(c => c.path)
  assert.ok(!paths.includes('docs/sdui/components/text.md'))
})

test('--only syncs one doc and ignores the spec version', () => {
  const root = fixtureRoot()
  writeFileSync(join(root, 'docs/sdui/manifest.json'), sduiManifest.replace('"specVersion": "1.0.0"', '"specVersion": "1.1.1"'))
  const plan = buildPlan(reader(downgraded), root, 'test', ['integration-guide'])
  assert.deepEqual(plan.downgrades, [])
  assert.deepEqual(diffPlan(plan, root).map(c => c.path), ['docs/integration/native-kmm.md', 'public/docs/native-kmm.md'])
  assert.throws(() => buildPlan(reader(downgraded), root, 'test', ['nope']), /nope/)
})

test('compareVersion looks at numeric parts only', () => {
  assert.ok(compareVersion('1.0.0', '1.1.1')! < 0)
  assert.equal(compareVersion('1.1.1', '1.1.1'), 0)
  assert.ok(compareVersion('1.2', '1.1.9')! > 0)
  assert.equal(compareVersion('abc', '1.0.0'), null)
})
