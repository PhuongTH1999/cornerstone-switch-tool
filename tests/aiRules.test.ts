import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ACTION_TOOLS, AI_HEADER, GEMINI_FALLBACK_MODEL, checkAiRequest, isPassingError, retryDelayMs, MINIMAX_FALLBACK_MODEL, parseMinimaxKey, pickMinimaxModel, costUsd, isAiProvider, isAutoId, keyTail, parseApiKey, parseGeminiKey, parseProviderKey, pickGeminiModel, toolApps, toolRange, toolTeams } from '../src/lib/ai/aiRules'

const FAKE_KEY = `sk-ant-api03-${'x'.repeat(40)}`
const ok = { host: 'localhost:5173', [AI_HEADER]: '1' }

test('checkAiRequest: only App Hub on this machine', () => {
  assert.equal(checkAiRequest('POST', ok), null)
  assert.equal(checkAiRequest('GET', { ...ok, origin: 'http://127.0.0.1:5173' }), null)
  assert.equal(checkAiRequest('PUT', ok)?.error, 'method_not_allowed')
  assert.equal(checkAiRequest('GET', { host: 'example.com', [AI_HEADER]: '1' })?.error, 'not_local')
  assert.equal(checkAiRequest('GET', { host: 'localhost:5173' })?.error, 'missing_header')
  assert.equal(checkAiRequest('POST', { ...ok, origin: 'https://evil.example' })?.error, 'origin_not_allowed')
})

test('parseApiKey: trims, refuses junk and admin keys', () => {
  assert.equal(parseApiKey(`  ${FAKE_KEY}\n`), FAKE_KEY)
  assert.equal(parseApiKey('sk-ant-short'), null)
  assert.equal(parseApiKey('hello'), null)
  assert.equal(parseApiKey(42), null)
  assert.equal(parseApiKey(`sk-ant-admin01-${'x'.repeat(40)}`), null)
  assert.equal(keyTail(FAKE_KEY), 'xxxx')
})

test('costUsd: Opus 5.5 prices per million tokens', () => {
  assert.equal(costUsd({ input_tokens: 1_000_000 }), 4)
  assert.equal(costUsd({ output_tokens: 1_000_000 }), 20)
  assert.ok(Math.abs(costUsd({ input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 10_000, cache_creation_input_tokens: 2000 }) - (0.004 + 0.01 + 0.002 + 0.01)) < 1e-9)
  assert.equal(costUsd({}), 0)
})

test('toolRange: quick ranges, custom days, limits', () => {
  const today = '2026-12-14'
  const t = toolRange({}, today)
  assert.ok(typeof t !== 'string' && t.env === 'production' && t.label === 'hôm nay')
  const week = toolRange({ range: '7d', env: 'uat' }, today)
  assert.ok(typeof week !== 'string' && week.env === 'uat' && week.to > week.from)
  const custom = toolRange({ from_day: '2026-12-01', to_day: '2026-12-07' }, today)
  assert.ok(typeof custom !== 'string' && custom.label === '2026-12-01 → 2026-12-07')
  assert.equal(typeof toolRange({ range: '30d' }, today), 'string')
  assert.equal(typeof toolRange({ env: 'prod' }, today), 'string')
  assert.equal(typeof toolRange({ from_day: '2026-10-01', to_day: '2026-12-07' }, today), 'string')
  assert.equal(typeof toolRange({ from_day: '2026-12-07', to_day: '2026-12-01' }, today), 'string')
  assert.equal(typeof toolRange({ from_day: '1/12/2026', to_day: '2026-12-07' }, today), 'string')
})

test('toolApps / toolTeams / isAutoId', () => {
  assert.deepEqual(toolApps(['vn.momo.Travel', 'travel', 'bus'], 10), ['travel', 'bus'])
  assert.deepEqual(toolApps(undefined, 10), [])
  assert.equal(toolApps(['a b'], 10), null)
  assert.equal(toolApps(['a', 'b', 'c'], 2), null)
  assert.equal(toolApps('travel', 10), null)
  assert.deepEqual(toolTeams(['promotion', 'promotion']), ['promotion'])
  assert.equal(toolTeams(['Promo Team']), null)
  assert.ok(isAutoId('6084710'))
  assert.ok(!isAutoId('6084710; rm -rf'))
  assert.ok(ACTION_TOOLS.has('webadmin_login') && !ACTION_TOOLS.has('feedback_list'))
})

test('parseGeminiKey: old AIza and new AQ. keys, nothing else', () => {
  const oldKey = `AIza${'x'.repeat(35)}`
  const newKey = `AQ.${'y'.repeat(50)}`
  assert.equal(parseGeminiKey(` ${oldKey}\n`), oldKey)
  assert.equal(parseGeminiKey(newKey), newKey)
  assert.equal(parseGeminiKey('short'), null)
  assert.equal(parseGeminiKey(`AQ.${'y'.repeat(40)} rm -rf`), null)
  assert.equal(parseProviderKey('gemini', newKey), newKey)
  assert.equal(parseProviderKey('claude', newKey), null)
  assert.ok(isAiProvider('gemini') && !isAiProvider('gpt'))
})

test('pickGeminiModel: alias first, else newest stable Flash', () => {
  const gen = ['generateContent']
  assert.equal(pickGeminiModel([{ name: 'models/gemini-3.6-flash', supportedGenerationMethods: gen }, { name: 'models/gemini-flash-latest', supportedGenerationMethods: gen }]), 'gemini-flash-latest')
  assert.equal(pickGeminiModel([
    { name: 'models/gemini-3.6-flash', supportedGenerationMethods: gen },
    { name: 'models/gemini-3.10-flash', supportedGenerationMethods: gen },
    { name: 'models/gemini-4-flash-preview-09', supportedGenerationMethods: gen },
    { name: 'models/gemini-3.8-flash-lite', supportedGenerationMethods: gen },
    { name: 'models/gemini-9-flash', supportedGenerationMethods: ['embedContent'] },
  ]), 'gemini-3.10-flash')
  assert.equal(pickGeminiModel([]), GEMINI_FALLBACK_MODEL)
})

test('isPassingError / retryDelayMs: which errors get Thử lại', () => {
  for (const st of [0, 429, 500, 502, 503, 504, 529]) assert.ok(isPassingError(st), String(st))
  for (const st of [400, 401, 403, 404, null, undefined]) assert.ok(!isPassingError(st), String(st))
  assert.equal(retryDelayMs(1), 2000)
  assert.equal(retryDelayMs(2), 5000)
})

test('MiniMax: key shape and model pick', () => {
  const key = `eyJ${'a'.repeat(200)}.${'b'.repeat(40)}`
  assert.equal(parseMinimaxKey(` ${key} `), key)
  assert.equal(parseMinimaxKey('short'), null)
  assert.equal(parseMinimaxKey(`${'a'.repeat(30)} x`), null)
  assert.equal(pickMinimaxModel(['MiniMax-M2.5', 'MiniMax-M3', 'MiniMax-M3.1-Flash-Preview', 'speech-02']), 'MiniMax-M3')
  assert.equal(pickMinimaxModel(['MiniMax-M2.7', 'MiniMax-M2.10']), 'MiniMax-M2.10')
  assert.equal(pickMinimaxModel([]), MINIMAX_FALLBACK_MODEL)
})
