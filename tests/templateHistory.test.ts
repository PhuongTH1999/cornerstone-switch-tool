import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { BuilderNode } from '../src/lib/builderNode'
import { LOCAL_CHANGES_LIMIT, LOCAL_HISTORY_LIMIT, SUMMARY_MAX_LENGTH, clearLocalVersions, loadLocalVersions, mergeVersions, recordLocalVersion, summarizeChange, type TemplateVersion } from '../src/lib/templateHistory'

const tree: BuilderNode = { id: 1, type: 'container', name: 'root', layout: 'column', children: [
  { id: 2, type: 'text', name: 'title', value: 'Hello' },
  { id: 3, type: 'button', name: 'cta', title: 'Go' },
] }

test('summarizes a new template', () => {
  assert.equal(summarizeChange(null, { name: 'A', tree }), 'Created · 3 components')
})

test('counts added, removed and edited layers and a rename', () => {
  const next: BuilderNode = { ...tree, children: [{ ...tree.children![0], value: 'Hi' }, { id: 4, type: 'image', name: 'logo' }] }
  // root is edited too: its children changed.
  assert.equal(summarizeChange({ name: 'A', tree }, { name: 'B', tree: next }), '+1 added · −1 removed · 2 edited · renamed “A” → “B”')
})

test('a move edits the parent only; `source` is ignored', () => {
  const moved: BuilderNode = { ...tree, children: [tree.children![1], { ...tree.children![0], source: { type: 'text' } }] }
  assert.equal(summarizeChange({ name: 'A', tree }, { name: 'A', tree: moved }), '1 edited')
  assert.equal(summarizeChange({ name: 'A', tree }, { name: 'A', tree: structuredClone(tree) }), 'No layer changes')
})

test('long summaries are clipped', () => {
  const summary = summarizeChange({ name: 'x'.repeat(150), tree }, { name: 'y'.repeat(150), tree })
  assert.equal(summary.length, SUMMARY_MAX_LENGTH)
  assert.ok(summary.endsWith('…'))
})

test('local history is newest first, capped, and cleared', t => {
  const store = new Map<string, string>()
  const original = globalThis.localStorage
  globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value) }, removeItem: key => { store.delete(key) } } as Storage
  t.after(() => { globalThis.localStorage = original })
  for (let i = 0; i < LOCAL_HISTORY_LIMIT + 5; i++) recordLocalVersion('t1', { name: 'A', summary: `save ${i}`, savedAt: i })
  const rows = loadLocalVersions('t1')
  assert.equal(rows.length, LOCAL_HISTORY_LIMIT)
  assert.equal(rows[0].summary, `save ${LOCAL_HISTORY_LIMIT + 4}`)
  assert.equal(rows[0].origin, 'local')
  assert.deepEqual(loadLocalVersions('other'), [])
  const change = { kind: 'changed' as const, layer: 'title', field: 'value', before: '"A"', after: '"B"' }
  recordLocalVersion('t1', { name: 'A', summary: '', savedAt: 999, changes: Array(LOCAL_CHANGES_LIMIT + 7).fill(change) })
  const [latest] = loadLocalVersions('t1')
  assert.equal(latest.changes!.length, LOCAL_CHANGES_LIMIT)
  assert.equal(latest.changeCount, LOCAL_CHANGES_LIMIT + 7)
  clearLocalVersions('t1')
  assert.deepEqual(loadLocalVersions('t1'), [])
})

test('local history without storage is empty, not an error', () => {
  assert.deepEqual(loadLocalVersions('t1'), [])
  assert.doesNotThrow(() => recordLocalVersion('t1', { name: 'A', summary: '', savedAt: 1 }))
})

test('merge keeps server versions and only the local saves older than them', () => {
  const server: TemplateVersion[] = [{ version: 1, name: 'A', summary: '', savedAt: 100, origin: 'server' }, { version: 2, name: 'A', summary: '', savedAt: 200, origin: 'server' }]
  const local: TemplateVersion[] = [{ name: 'A', summary: 'dup', savedAt: 150, origin: 'local' }, { name: 'A', summary: 'old', savedAt: 50, origin: 'local' }]
  assert.deepEqual(mergeVersions(server, local).map(entry => entry.version ?? entry.summary), [2, 1, 'old'])
  assert.equal(mergeVersions([], local), local)
})
