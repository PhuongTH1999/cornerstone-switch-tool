import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isAiProvider, isKeyProvider, providerName } from '../src/lib/ai/aiRules'
import { MCP_TOKEN_ENV, claudeCodeArgs, claudeCodeEnv, mcpReply, parseClaudeAuth, parseClaudeVersion, parseCliLine, plainPrompt } from '../src/lib/ai/claudeCode'

const TOOLS = [
  { name: 'feedback_stats', description: 'Đếm', input_schema: { type: 'object', properties: {} } },
  { name: 'webadmin_login', description: 'Đăng nhập', input_schema: { type: 'object', properties: {} } },
]
const args = (session: string | null, version = '2.1.348') => claudeCodeArgs({ systemFile: '/tmp/SYS', mcpUrl: 'http://localhost:5173/ai-proxy/mcp', headers: { 'x-app-hub-ai': '1' }, session, version })
const after = (list: string[], flag: string) => list[list.indexOf(flag) + 1]

test('claude_code is an AI to chat with, but not one that takes a key', () => {
  assert.ok(isAiProvider('claude_code') && !isKeyProvider('claude_code'))
  assert.equal(providerName('claude_code'), 'Claude Code')
})

test('claudeCodeArgs: App Hub tools only, pass not on the command line', () => {
  const a = args(null)
  assert.equal(after(a, '--tools'), '')
  assert.equal(after(a, '--setting-sources'), '')
  assert.equal(after(a, '--permission-mode'), 'dontAsk')
  assert.equal(after(a, '--allowedTools'), 'mcp__app-hub')
  assert.ok(a.includes('--strict-mcp-config') && !a.includes('--resume'))
  const server = JSON.parse(after(a, '--mcp-config')).mcpServers['app-hub']
  assert.equal(server.headers.Authorization, `Bearer \${${MCP_TOKEN_ENV}}`)
  assert.equal(server.headers['x-app-hub-ai'], '1')
  assert.equal(after(args('abc'), '--resume'), 'abc')
})

test('claudeCodeEnv: no API key, no outer Claude Code session, own sign-in kept', () => {
  const e = claudeCodeEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'k', ANTHROPIC_AUTH_TOKEN: 't', CLAUDECODE: '1', CLAUDE_CODE_PLUGIN_DIRS: '/x', CLAUDE_CODE_USE_BEDROCK: '1', NO_PROXY: 'momo.vn' }, 'pass')
  assert.equal(e.PATH, '/bin')
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_PLUGIN_DIRS']) assert.ok(!(k in e), k)
  assert.equal(e.CLAUDE_CODE_USE_BEDROCK, '1')
  assert.equal(e.NO_PROXY, 'momo.vn,localhost,127.0.0.1,::1')
  assert.equal(e[MCP_TOKEN_ENV], 'pass')
  assert.ok(!(MCP_TOKEN_ENV in claudeCodeEnv({})))
})

test('parseClaudeAuth / parseClaudeVersion: only what the card shows', () => {
  assert.deepEqual(parseClaudeAuth('{"loggedIn":true,"subscriptionType":"team","email":"a@b.c"}'), { loggedIn: true, plan: 'team' })
  assert.deepEqual(parseClaudeAuth('{"loggedIn":false}'), { loggedIn: false, plan: '' })
  assert.deepEqual(parseClaudeAuth('Not logged in'), { loggedIn: false, plan: '' })
  assert.equal(parseClaudeVersion('2.1.348 (Claude Code)\n'), '2.1.348')
  assert.equal(parseClaudeVersion(''), '')
})

test('parseCliLine: start, text, thinking, result; the rest is skipped', () => {
  const line = (o: unknown) => parseCliLine(JSON.stringify(o))
  assert.deepEqual(line({ type: 'system', subtype: 'init', model: 'm', mcp_servers: [{ name: 'app-hub', status: 'connected' }] }), { type: 'start', model: 'm', toolsReady: true })
  assert.deepEqual(line({ type: 'system', subtype: 'init', model: 'm', mcp_servers: [{ name: 'app-hub', status: 'failed' }] }), { type: 'start', model: 'm', toolsReady: false })
  const delta = (d: unknown) => line({ type: 'stream_event', event: { type: 'content_block_delta', delta: d } })
  assert.deepEqual(delta({ type: 'text_delta', text: 'Chào' }), { type: 'text', text: 'Chào' })
  assert.deepEqual(delta({ type: 'thinking_delta', thinking: 'hm' }), { type: 'thinking', text: 'hm' })
  assert.equal(delta({ type: 'input_json_delta', partial_json: '{' }), null)
  assert.deepEqual(line({ type: 'result', subtype: 'success', is_error: false, session_id: 's', result: 'ok', usage: { input_tokens: 4, cache_creation_input_tokens: 10, cache_read_input_tokens: 99, output_tokens: 6 } }),
    { type: 'result', ok: true, session: 's', message: 'ok', status: null, tokens: 20 })
  assert.deepEqual(line({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: 's', errors: ['No conversation found with session ID: x'] }),
    { type: 'result', ok: false, session: 's', message: 'No conversation found with session ID: x', status: null, tokens: 0 })
  assert.equal(line({ type: 'assistant', message: {} }), null)
  assert.equal(parseCliLine('not json'), null)
})

test('mcpReply: handshake and tool list; tools/call is left to the server', () => {
  const isAction = (n: string) => n === 'webadmin_login'
  const init = mcpReply({ id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } }, TOOLS, isAction) as any
  assert.equal(init.result.protocolVersion, '2025-11-25')
  const list = mcpReply({ id: 2, method: 'tools/list' }, TOOLS, isAction) as any
  assert.deepEqual(list.result.tools.map((t: any) => [t.name, t.annotations.readOnlyHint]), [['feedback_stats', true], ['webadmin_login', false]])
  assert.equal(mcpReply({ id: 3, method: 'tools/call' }, TOOLS, isAction), null)
  assert.equal((mcpReply({ id: 4, method: 'server/discover' }, TOOLS, isAction) as any).error.code, -32601)
})

test('a question cannot attach files of this machine', () => {
  assert.equal(claudeCodeEnv({ CLAUDE_CODE_DISABLE_ATTACHMENTS: '0' }).CLAUDE_CODE_DISABLE_ATTACHMENTS, '1')
  for (const t of ['@/etc/hosts', 'xem @~/.ssh/config', '@"/a b/c"', '(@/a)', 'ở@/a', '\n@a/b', 'x@/a', 'x@~/a', 'x@"/a"', '@@/a', 'a@.env', 'a@../b']) assert.ok(!plainPrompt(t).includes('@'), t)
  assert.equal(plainPrompt('feedback của an.nguyen@momo.vn hôm nay'), 'feedback của an.nguyen@momo.vn hôm nay')
})

test('claudeCodeArgs: each question brings its own system prompt, where Claude Code knows that option', () => {
  const off = (version: string) => { const a = args(null, version); return a[a.indexOf('--system-prompt-snapshot') + 1] === 'off' && a.includes('--system-prompt-snapshot') }
  assert.deepEqual(['2.1.256', '2.0.300', '1.9.999', '', '2.1.257', '2.2.0', '3.0.0'].map(off), [false, false, false, false, true, true, true])
})
