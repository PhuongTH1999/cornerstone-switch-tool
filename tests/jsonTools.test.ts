import { test } from 'node:test'
import assert from 'node:assert/strict'
import { escapeJson, formatJson, jsonStats, layoutPath, minifyJson, sortKeysJson, unescapeJson } from '../src/lib/devtools/jsonTools'

const ok = (r: { ok: boolean; text?: string }) => { assert.equal(r.ok, true); return (r as { text: string }).text }

test('format, minify and sort keys', () => {
  assert.equal(ok(formatJson('{"b":1,"a":[1,2]}')), '{\n  "b": 1,\n  "a": [\n    1,\n    2\n  ]\n}')
  assert.equal(ok(minifyJson('{ "a" : [ 1 , 2 ] }')), '{"a":[1,2]}')
  assert.equal(ok(sortKeysJson('{"b":{"d":1,"c":2},"a":[{"z":1,"y":2}]}', 0)), '{"a":[{"y":2,"z":1}],"b":{"c":2,"d":1}}')
  const bad = formatJson('{nope')
  assert.equal(bad.ok, false)
  assert.equal(formatJson('  ').ok, false)
})

test('unescape handles quoted, bare and nested escaped JSON', () => {
  assert.equal(ok(unescapeJson('"{\\"a\\":1}"', 0)), '{"a":1}')
  assert.equal(ok(unescapeJson('{\\"a\\":1}', 0)), '{"a":1}')
  assert.equal(ok(unescapeJson(JSON.stringify(JSON.stringify(JSON.stringify({ a: [1] }))), 0)), '{"a":[1]}')
  assert.equal(ok(unescapeJson('{"a":1}', 0)), '{"a":1}')
  assert.equal(unescapeJson('"hello"').ok, false)
  assert.equal(unescapeJson('not json').ok, false)
})

test('escape round-trips through unescape', () => {
  const escaped = ok(escapeJson('{"a":"x\\"y"}'))
  assert.equal(escaped, '"{\\"a\\":\\"x\\\\\\"y\\"}"')
  assert.equal(ok(unescapeJson(escaped, 0)), '{"a":"x\\"y"}')
})

test('stats', () => {
  assert.deepEqual(jsonStats('[1,2,3]'), { valid: true, bytes: 7, kind: 'array', size: 3 })
  assert.equal(jsonStats('{"á":1}').bytes, 8)
  assert.equal(jsonStats('{').valid, false)
  assert.equal(jsonStats('').valid, false)
})

test('layoutPath finds blocks and zones, with or without the API wrapper', () => {
  const bare = JSON.stringify({ lazy_loads: ['junk', { block_id: 'A', data: [{}, {}] }, { block_id: 'B', data: [] }] })
  assert.deepEqual(layoutPath(bare, { block: 0 }), ['lazy_loads', 1])
  assert.deepEqual(layoutPath(bare, { block: 1 }), ['lazy_loads', 2])
  assert.deepEqual(layoutPath(bare, { block: 0, zone: 1 }), ['lazy_loads', 1, 'data', 1])
  assert.deepEqual(layoutPath(bare, { block: 0, zone: 5 }), ['lazy_loads', 1])
  const wrapped = JSON.stringify({ success: true, data: { lazy_loads: [{ block_id: 'A', data: [] }], first_loads: [{ type: 'x' }, { type: 'floating_icon' }] } })
  assert.deepEqual(layoutPath(wrapped, { block: 0 }), ['data', 'lazy_loads', 0])
  assert.deepEqual(layoutPath(wrapped, { zone: 1, floating: true }), ['data', 'first_loads', 1])
  assert.equal(layoutPath('{bad', { block: 0 }), null)
  assert.equal(layoutPath(bare, { block: 9 }), null)
})
