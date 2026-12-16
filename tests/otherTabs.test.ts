import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sessionChange } from '../src/lib/otherTabs'

const token = (body: object, sign = 'x') => `h.${Buffer.from(JSON.stringify(body)).toString('base64url')}.${sign}`
const A = token({ email: 'a@x', exp: 1 })
const change = (oldValue: string | null, newValue: string | null, key: string | null = 'token') => sessionChange({ key, oldValue, newValue }, 'token')

test('another tab signs out, clears the storage, or signs in as someone else: this tab reloads', () => {
  assert.equal(change(A, null), 'reload')
  assert.equal(change(null, null, null), 'reload')
  assert.equal(change(A, token({ email: 'b@x' })), 'reload')
  assert.equal(change(null, A), 'reload')
  // Cannot tell who it is for
  assert.equal(change('old', 'new'), 'reload')
  assert.equal(change(A, token({ exp: 2 })), 'reload')
})

test('a new token for the same person, or any other key, does not reload', () => {
  assert.equal(change(A, token({ email: 'a@x', exp: 2 }, 'y')), 'renew')
  assert.equal(change(token({ sub: '1' }), token({ sub: '1', exp: 2 })), 'renew')
  assert.equal(change(A, A), null)
  assert.equal(change('light', 'dark', 'cornerstone-theme'), null)
})
