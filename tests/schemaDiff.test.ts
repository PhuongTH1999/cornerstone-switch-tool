import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diffSchemas, VALUE_PREVIEW_LENGTH } from '../src/lib/schemaDiff'

const text = (id: string, value: string, style: object = {}) => ({ type: 'text', property: { id }, value, style })
const widget = (children: object[], extra: object = {}) => ({
  type: 'template_widget', templateType: 'SDUI_WIDGET', ...extra,
  data: [{ type: 'container', property: { id: 'root', layout: 'column' }, value: { children }, style: {} }],
})

test('no changes', () => {
  assert.deepEqual(diffSchemas(widget([text('title', 'Hi')]), widget([text('title', 'Hi')])), [])
})

test('field changes are named by layer, with path inside the layer', () => {
  const changes = diffSchemas(
    widget([text('title', 'Hi', { color: '#000' })]),
    widget([text('title', 'Hello', { color: '#000', fontSize: 14 })]),
  )
  assert.deepEqual(changes, [
    { kind: 'changed', layer: 'title', field: 'value', before: '"Hi"', after: '"Hello"' },
    { kind: 'added', layer: 'title', field: 'style.fontSize', after: '14' },
  ])
})

test('inserting a named layer reports one added layer, not shifted siblings', () => {
  const changes = diffSchemas(
    widget([text('title', 'A'), text('subtitle', 'B')]),
    widget([text('badge', 'New'), text('title', 'A'), text('subtitle', 'B')]),
  )
  assert.deepEqual(changes, [{ kind: 'added', layer: 'badge', field: '', after: 'text' }])
})

test('removed layers, reorders and type changes', () => {
  assert.deepEqual(diffSchemas(widget([text('title', 'A'), text('subtitle', 'B')]), widget([text('subtitle', 'B')])),
    [{ kind: 'removed', layer: 'title', field: '', before: 'text' }])
  assert.deepEqual(diffSchemas(widget([text('title', 'A'), text('subtitle', 'B')]), widget([text('subtitle', 'B'), text('title', 'A')])),
    [{ kind: 'changed', layer: 'root', field: 'value.children.order', before: '["title","subtitle"]', after: '["subtitle","title"]' }])
  assert.deepEqual(diffSchemas(widget([text('cta', 'Go')]), widget([{ type: 'button', property: { id: 'cta' }, value: { title: 'Go' } }])),
    [{ kind: 'removed', layer: 'cta', field: '', before: 'text' }, { kind: 'added', layer: 'cta', field: '', after: 'button' }])
})

test('unnamed or duplicate layers are matched by position', () => {
  const plain = (value: string) => ({ type: 'text', value })
  assert.deepEqual(diffSchemas(widget([plain('A'), plain('B')]), widget([plain('A'), plain('C')])),
    [{ kind: 'changed', layer: 'text', field: 'value', before: '"B"', after: '"C"' }])
})

test('objects with a type outside data / children (e.g. onTap) stay fields of their layer', () => {
  const tap = (url: string) => ({ ...text('title', 'A'), onTap: { type: 'deeplink', url } })
  assert.deepEqual(diffSchemas(widget([tap('momo://a')]), widget([tap('momo://b')])),
    [{ kind: 'changed', layer: 'title', field: 'onTap.url', before: '"momo://a"', after: '"momo://b"' }])
})

test('wrapper fields belong to the template and long values are clipped', () => {
  const long = 'x'.repeat(200)
  const [change] = diffSchemas(widget([], { dynamic_fields: [] }), widget([], { dynamic_fields: [{ path: long }] }))
  assert.equal(change.layer, 'template')
  assert.equal(change.field, 'dynamic_fields[0]')
  assert.equal(change.after!.length, VALUE_PREVIEW_LENGTH)
  assert.ok(change.after!.endsWith('…'))
})
