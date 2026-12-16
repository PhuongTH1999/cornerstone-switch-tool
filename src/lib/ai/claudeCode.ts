// Claude Code (the CLI) as one of the AIs in the chat: how it is started, what it prints, what App Hub's tools look like to it.
// Pure functions, shared by the local proxy (server/claudeCode.ts) and the tests.
// App Hub only starts the person's own Claude Code. It never reads, asks for or stores a Claude login.

/** Name of App Hub's tool server inside Claude Code: its tools are called mcp__app-hub__<tool>. */
export const MCP_NAME = 'app-hub'
/** Under AI_PROXY_PATH: where Claude Code calls App Hub's tools while a question runs. */
export const MCP_ROUTE = '/mcp'
/** Holds the one-time pass for the tool server; named in the config, so the value is not on the command line. */
export const MCP_TOKEN_ENV = 'APP_HUB_MCP_TOKEN'

export interface ClaudeCodeStatus { installed: boolean, loggedIn: boolean, version: string, plan: string }
export const NO_CLAUDE_CODE: ClaudeCodeStatus = { installed: false, loggedIn: false, version: '', plan: '' }

/** What the person types in their own terminal when Claude Code is not signed in. */
export const CLAUDE_LOGIN_COMMAND = 'claude auth login'
export const CLAUDE_INSTALL_URL = 'https://code.claude.com/docs/en/setup'

/** "2.1.348 (Claude Code)" → "2.1.348". */
export const parseClaudeVersion = (stdout: string): string => /^(\d+\.\d+\.\d+)/.exec(stdout.trim())?.[1] ?? ''

/** Reads `claude auth status`. Only "signed in" and the plan name are kept: no email, no organisation. */
export function parseClaudeAuth(stdout: string): { loggedIn: boolean, plan: string } {
  try {
    const v = JSON.parse(stdout) as { loggedIn?: unknown, subscriptionType?: unknown }
    const plan = typeof v.subscriptionType === 'string' && /^[a-z0-9_ -]{1,30}$/i.test(v.subscriptionType) ? v.subscriptionType : ''
    return { loggedIn: v.loggedIn === true, plan }
  } catch { return { loggedIn: false, plan: '' } }
}

const KEEP_CLAUDE_ENV = new Set(['CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'])

/**
 * Environment for Claude Code. Left out: API keys (the card promises the signed-in account, not a key left in the
 * shell) and settings of another Claude Code session, when yarn dev was started from inside one.
 */
export function claudeCodeEnv(env: Record<string, string | undefined>, token = ''): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {}
  for (const [k, v] of Object.entries(env)) {
    if (k === 'ANTHROPIC_API_KEY' || k === 'ANTHROPIC_AUTH_TOKEN' || k === 'CLAUDECODE') continue
    if (k.startsWith('CLAUDE_CODE_') && !KEEP_CLAUDE_ENV.has(k)) continue
    out[k] = v
  }
  // The tool server is on this machine: never through a company proxy
  const noProxy = [env.NO_PROXY || env.no_proxy, 'localhost', '127.0.0.1', '::1'].filter(Boolean).join(',')
  return {
    ...out, NO_PROXY: noProxy, no_proxy: noProxy, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    // "@/a/file" in a question would attach that file even with no tools on; plainPrompt covers versions without this setting
    CLAUDE_CODE_DISABLE_ATTACHMENTS: '1',
    // A tool may wait 5 minutes for Cho phép, 2 for the terminal, then 5 for npm install
    MCP_TOOL_TIMEOUT: '900000', MAX_MCP_OUTPUT_TOKENS: '50000',
    ...(token ? { [MCP_TOKEN_ENV]: token } : {}),
  }
}

/**
 * The question as Claude Code gets it: "@" is swapped for a look-alike, so it cannot name a file on this machine to attach.
 * An address such as an@momo.vn stays, because people search feedback by it.
 */
export const plainPrompt = (text: string): string => text.replace(/(?<![A-Za-z0-9._%+-])@|@(?![A-Za-z0-9])/g, '＠')

/** From 2.1.257 on Claude Code has the option to turn that off; older versions stop at an option they do not know. */
function keepsFirstPrompt(version: string): boolean {
  const [major, minor, patch] = version.split('.').map(Number)
  return major > 2 || (major === 2 && (minor > 1 || (minor === 1 && patch >= 257)))
}

/**
 * Command line for one question (the question itself goes in on stdin). Claude Code gets App Hub's tools only:
 * no shell, no files, none of the person's own settings, hooks, skills or tool servers.
 */
export function claudeCodeArgs(o: { systemFile: string, mcpUrl: string, headers: Record<string, string>, session: string | null, version: string }): string[] {
  const config = { mcpServers: { [MCP_NAME]: { type: 'http', url: o.mcpUrl, headers: { ...o.headers, Authorization: `Bearer \${${MCP_TOKEN_ENV}}` } } } }
  return [
    '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--tools', '', '--strict-mcp-config', '--mcp-config', JSON.stringify(config), '--allowedTools', `mcp__${MCP_NAME}`,
    '--permission-mode', 'dontAsk', '--setting-sources', '', '--disable-slash-commands',
    // A file: what is on the command line can be read by every program on the machine
    '--system-prompt-file', o.systemFile,
    // The App Hub text in it changes with every question; by default the first one is recorded and used for the whole chat
    ...(keepsFirstPrompt(o.version) ? ['--system-prompt-snapshot', 'off'] : []),
    ...(o.session ? ['--resume', o.session] : []),
  ]
}

export type CliEvent =
  | { type: 'start', model: string, toolsReady: boolean }
  | { type: 'text', text: string }
  | { type: 'thinking', text: string }
  | { type: 'result', ok: boolean, session: string, message: string, status: number | null, tokens: number }

/** One line of Claude Code's stream-json output; null for the lines the chat does not need. */
export function parseCliLine(line: string): CliEvent | null {
  let o: Record<string, any>
  try { o = JSON.parse(line) as Record<string, any> } catch { return null }
  if (!o || typeof o !== 'object') return null
  if (o.type === 'system' && o.subtype === 'init') {
    const servers = Array.isArray(o.mcp_servers) ? o.mcp_servers as Array<{ name?: string, status?: string }> : []
    return { type: 'start', model: typeof o.model === 'string' ? o.model : '', toolsReady: servers.some(s => s.name === MCP_NAME && s.status !== 'failed') }
  }
  if (o.type === 'stream_event' && o.event?.type === 'content_block_delta') {
    const d = o.event.delta
    if (d?.type === 'text_delta' && d.text) return { type: 'text', text: String(d.text) }
    if (d?.type === 'thinking_delta' && d.thinking) return { type: 'thinking', text: String(d.thinking) }
    return null
  }
  if (o.type === 'result') {
    const u = o.usage ?? {}
    const errors = Array.isArray(o.errors) ? o.errors.filter((e: unknown) => typeof e === 'string').join(' ') : ''
    return {
      type: 'result', ok: o.is_error !== true && o.subtype === 'success', session: typeof o.session_id === 'string' ? o.session_id : '',
      message: typeof o.result === 'string' && o.result ? o.result : errors, status: typeof o.api_error_status === 'number' ? o.api_error_status : null,
      tokens: (Number(u.input_tokens) || 0) + (Number(u.cache_creation_input_tokens) || 0) + (Number(u.output_tokens) || 0),
    }
  }
  return null
}

export interface McpToolDef { name: string, description: string, input_schema: Record<string, unknown> }
export interface McpRequest { id?: string | number, method?: string, params?: Record<string, unknown> }

/** Answers the MCP calls that need no work; null for tools/call, which the server runs itself. */
export function mcpReply(m: McpRequest, tools: McpToolDef[], isAction: (name: string) => boolean): Record<string, unknown> | null {
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: m.id, result })
  if (m.method === 'initialize') return ok({ protocolVersion: typeof m.params?.protocolVersion === 'string' ? m.params.protocolVersion : '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: MCP_NAME, version: '1.0.0' } })
  if (m.method === 'ping') return ok({})
  if (m.method === 'tools/list') return ok({ tools: tools.map(t => ({ name: t.name, description: t.description, inputSchema: t.input_schema, annotations: { readOnlyHint: !isAction(t.name) } })) })
  if (m.method === 'tools/call') return null
  return { jsonrpc: '2.0', id: m.id ?? null, error: { code: -32601, message: 'Method not found' } }
}
