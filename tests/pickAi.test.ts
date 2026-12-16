import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clearChats, memory, setChatOwner } from '../src/lib/ai/chatMemory'
import { pickAi, sameAi, type Options } from '../src/lib/ai/pickAi'

const web: Options = { web: true, talk: null, source: 'team', chosen: null, teamChoice: null, team: ['minimax', 'gemini'], connected: null, localDown: false }
const dev: Options = { ...web, web: false, connected: ['gemini'] }

test('someone who never picked gets the first AI that works', () => {
  assert.deepEqual(pickAi(web), { side: 'team', team: 'minimax', own: 'claude', off: null })
  assert.equal(pickAi(dev).side, 'team')
  assert.deepEqual(pickAi({ ...dev, team: [] }), { side: 'own', team: null, own: 'gemini', off: null })
  assert.equal(pickAi({ ...dev, team: ['momo'], connected: null, localDown: true }).team, 'momo')
})

test('a team AI that leaves the list is not replaced by another one', () => {
  for (const base of [web, dev]) {
    const left = { ...base, team: ['gemini' as const] }
    assert.deepEqual([pickAi({ ...left, talk: 'team:minimax' }).team, pickAi({ ...left, talk: 'team:minimax' }).off], [null, 'minimax'])
    assert.deepEqual([pickAi({ ...left, teamChoice: 'minimax' }).team, pickAi({ ...left, teamChoice: 'minimax' }).off], [null, 'minimax'])
    // Nothing is said while the list is not known
    assert.equal(pickAi({ ...base, team: null, talk: 'team:minimax' }).off, null)
  }
  assert.equal(pickAi({ ...dev, team: [], teamChoice: 'minimax' }).side, 'team')
})

test('a failed status on yarn dev does not move a personal chat to the team AI', () => {
  const down = { ...dev, connected: null, localDown: true }
  assert.deepEqual([pickAi({ ...down, talk: 'own:gemini' }).side, pickAi({ ...down, talk: 'own:gemini' }).own], ['own', 'gemini'])
  assert.equal(pickAi({ ...down, source: 'local', chosen: 'gemini' }).side, 'own')
  // The team AI turning up later does not take it over either
  assert.equal(pickAi({ ...dev, talk: 'own:gemini' }).side, 'own')
})

test('a personal AI that was picked is not replaced by another with a key', () => {
  assert.equal(pickAi({ ...dev, source: 'local', chosen: 'claude', connected: ['gemini'] }).own, 'claude')
  assert.equal(pickAi({ ...web, source: 'local', chosen: 'claude_code' }).side, 'own')
})

test('a conversation only goes on with its own AI', () => {
  assert.equal(sameAi(null, 'team:gemini'), true)
  assert.equal(sameAi('team:gemini', 'team:gemini'), true)
  for (const other of ['team:minimax', 'own:gemini', 'own:claude_code'] as const) assert.equal(sameAi('team:gemini', other), false)
})

const fill = () => Object.assign(memory, { items: [{ kind: 'me', text: 'bí mật' }], ai: 'team:gemini', sim: 'missing', parked: { chatId: 'p', items: [{ kind: 'ai', text: 'bí mật' }], ai: 'own:claude_code' } })
const empty = () => memory.items.length === 0 && memory.ai === null && memory.parked === null && memory.sim === null

test('signing out or another account clears every conversation; the same account keeps them', () => {
  setChatOwner('a@x'); fill()
  const { chatId } = memory
  setChatOwner('a@x')
  assert.equal(memory.items.length, 1)
  setChatOwner('b@x')
  assert.ok(empty()); assert.notEqual(memory.chatId, chatId)
  fill(); setChatOwner(null); assert.ok(empty())
  fill(); clearChats(); assert.ok(empty())
})
