// Local proxy: App Hub page → /webadmin-proxy/* → the `webadmin` CLI on this machine → Webadmin API.
// Only on the Vite dev/preview server: the CLI signs requests and logs in with SSO as the person
// running it, so there is nothing equivalent on the hosted (Vercel) site.
// Validation, trimming and safety rules live in src/lib/webadmin/feedbackProxy.ts.
// Nothing is logged or stored; logs pass through memory only.
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import {
  ALL_APPS_TEAM, MAX_LOG_BYTES, STATS_MAX_PAGES, STATS_PAGE_SIZE, WEBADMIN_PROXY_PATH, appKey, checkLocalRequest, extractCliJson,
  SCAN_MAX_LOGS_PER_APP, logFileName, parseEnv, parseListQuery, parseLogQuery, parseRange, parseScanList, parseStatus, scanAppIds, parseTeamList, parseTeams, pickLogUrl, projectConfigTeams,
  projectAllApps, projectDetail, projectList, projectTeamApps, statsArgs, teamAppsArgs, type AppEntry, type CellTeam, type CliStatus, type FeedbackDetail, type FeedbackRow, type ProxyError, type WebadminEnv,
} from '../src/lib/webadmin/feedbackProxy'
import { isAutoError, summarize } from '../src/lib/webadmin/feedbackStats'
import { parseLog } from '../src/lib/feedbackLog/parse'
import { analyzeLog } from '../src/lib/feedbackLog/analyze'
import { analyzeCornerstone } from '../src/lib/feedbackLog/cornerstone'
import { multiRefGroups, type ScanLogResult } from '../src/lib/feedbackLog/refScan'
import { maskSecrets } from '../src/lib/feedbackLog/mask'
import { keep } from './children'

const BIN = 'webadmin'
const CLI_TIMEOUT_MS = 45_000
const LOG_TIMEOUT_MS = 60_000

export interface CliRun { stdout: string, stderr: string, missing: boolean }

function runCli(args: string[]): Promise<CliRun> {
  return new Promise(resolve => {
    keep(execFile(BIN, args, { timeout: CLI_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } }, (error, stdout, stderr) => {
      const missing = (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') + (error && !missing && !stderr ? `\n✖ ${error.message}` : ''), missing })
    }))
  })
}

// The CLI keeps one environment for the whole machine (~/.webadmin/config.json), so calls that
// may switch it run one at a time.
let queue: Promise<unknown> = Promise.resolve()
function serial<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task)
  queue = next.catch(() => undefined)
  return next
}

async function readStatus(): Promise<CliStatus> {
  const run = await runCli(['status'])
  if (run.missing) return { installed: false, loggedIn: false, expired: false, user: '', env: null }
  return parseStatus(run.stdout)
}

class ProxyFailure extends Error {
  constructor(readonly info: ProxyError) { super(info.message) }
}

const MISSING: ProxyError = { status: 503, error: 'cli_missing', message: 'Chưa cài Webadmin CLI trên máy này: npm i -g @momo-platform/webadmin-cli' }

/** The person's own environment while a read has switched away from it; null when nothing is to be put back. */
let ownEnv: WebadminEnv | null = null
/** Where that read switched to. */
let readEnv: WebadminEnv | null = null
let closing = false

/** A switch back failed earlier, and the CLI is no longer where that read left it: the person chose again, so leave it. */
function forgetIfMoved(current: WebadminEnv | null): void {
  if (ownEnv && current !== readEnv) ownEnv = null
}

async function putBackEnv(): Promise<void> {
  if (!ownEnv) return
  const set = await runCli(['env', 'set', ownEnv])
  if (!set.missing && !/✖/.test(set.stderr)) ownEnv = null
  else console.warn(`[webadmin-proxy] could not switch back to ${ownEnv}`)
}

/** Before the program stops: no new reads, and the person's environment is back. */
export async function closeWebadmin(): Promise<void> {
  closing = true
  await queue
  if (!ownEnv) return
  forgetIfMoved((await readStatus()).env)
  await putBackEnv()
}

/** The person chose this environment, so nothing older is put back over it. */
export const setWebadminEnv = (env: WebadminEnv): Promise<CliRun> => serial(async () => {
  ownEnv = null
  return runCli(['env', 'set', env])
})

/** Runs a data command in `env`. A switch is undone right after: the CLI's environment also rules the person's own terminal. */
async function runInEnv(env: WebadminEnv, args: string[]): Promise<unknown> {
  return serial(async () => {
    if (closing) throw new ProxyFailure({ status: 503, error: 'stopping', message: 'Đang tắt.' })
    const status = await readStatus()
    if (!status.installed) throw new ProxyFailure(MISSING)
    forgetIfMoved(status.env)
    let run: CliRun
    try {
      if (status.env !== env) {
        // Still set when an earlier switch back failed: that one is the person's
        ownEnv ??= status.env
        readEnv = env
        const set = await runCli(['env', 'set', env])
        if (set.missing) throw new ProxyFailure(MISSING)
        if (/✖/.test(set.stderr)) throw new ProxyFailure({ status: 502, error: 'env_switch_failed', message: `Không đổi được môi trường sang ${env}.` })
      }
      run = await runCli(args)
    } finally {
      await putBackEnv()
    }
    if (run.missing) throw new ProxyFailure(MISSING)
    const out = extractCliJson(run.stdout, run.stderr)
    if (!out.ok) {
      throw new ProxyFailure(out.kind === 'auth'
        ? { status: 401, error: 'not_logged_in', message: 'Chưa đăng nhập hoặc phiên đã hết hạn. Chạy: webadmin login' }
        : { status: 502, error: 'cli_error', message: out.message })
    }
    return out.json
  })
}

// A team's mini apps change rarely: read them once per 10 minutes per env.
const TEAM_APPS_TTL_MS = 10 * 60_000
const teamAppsCache = new Map<string, { apps: Set<string>, at: number }>()

async function teamApps(env: WebadminEnv, team: string): Promise<Set<string>> {
  const key = `${env}|${team}`
  const hit = teamAppsCache.get(key)
  if (hit && Date.now() - hit.at < TEAM_APPS_TTL_MS) return hit.apps
  const apps = new Set(projectTeamApps(await runInEnv(env, teamAppsArgs(team))).map(appKey))
  teamAppsCache.set(key, { apps, at: Date.now() })
  return apps
}

// Rows read for counting stay in memory for 2 minutes, so switching team or opening the filtered list
// does not read the same range again. Memory only, on this machine; "Làm mới" (fresh=1) skips it.
const ROWS_TTL_MS = 2 * 60_000
const rowsCache = new Map<string, { value: { rows: FeedbackRow[], total: number, complete: boolean }, at: number }>()

/** Every row of a range (with the given filters), up to STATS_PAGE_SIZE × STATS_MAX_PAGES. */
async function readAll(env: WebadminEnv, from: number, to: number, filterArgs: string[] = [], fresh = false): Promise<{ rows: FeedbackRow[], total: number, complete: boolean }> {
  const key = [env, from, to, ...filterArgs].join('|')
  const hit = rowsCache.get(key)
  if (hit && !fresh && Date.now() - hit.at < ROWS_TTL_MS) return hit.value
  for (const [k, v] of rowsCache) if (Date.now() - v.at >= ROWS_TTL_MS) rowsCache.delete(k)
  const value = await readAllFresh(env, from, to, filterArgs)
  rowsCache.set(key, { value, at: Date.now() })
  return value
}

async function readAllFresh(env: WebadminEnv, from: number, to: number, filterArgs: string[]): Promise<{ rows: FeedbackRow[], total: number, complete: boolean }> {
  const rows: FeedbackRow[] = []
  let total = 0
  for (let page = 1; page <= STATS_MAX_PAGES; page++) {
    const list = projectList(await runInEnv(env, [...statsArgs(from, to, page), ...filterArgs]))
    total = list.total
    rows.push(...list.rows)
    if (list.rows.length < STATS_PAGE_SIZE || rows.length >= total) break
  }
  return { rows, total, complete: rows.length >= total }
}

const inTeam = (apps: Set<string>) => (row: FeedbackRow) => apps.has(appKey(row.miniAppId))

/** Mini apps of several teams together; null = no team chosen (every mini app) */
async function appsOfTeams(env: WebadminEnv, teams: string[]): Promise<Set<string> | null> {
  if (!teams.length) return null
  const all = new Set<string>()
  for (const team of teams) for (const app of await teamApps(env, team)) all.add(app)
  return all
}

// Every mini app (the MoMo Super App team holds them all, each with its own cellTeam): once per 10 minutes per env
const allAppsCache = new Map<WebadminEnv, { apps: AppEntry[], at: number }>()
async function allApps(env: WebadminEnv): Promise<AppEntry[]> {
  const hit = allAppsCache.get(env)
  if (hit && Date.now() - hit.at < TEAM_APPS_TTL_MS) return hit.apps
  const apps = projectAllApps(await runInEnv(env, teamAppsArgs(ALL_APPS_TEAM)))
  allAppsCache.set(env, { apps, at: Date.now() })
  return apps
}

/** The user's teams with icons, as the CLI saved them at login; the `webadmin team` table when that file can't be read. */
async function readTeams(): Promise<CellTeam[] | null> {
  try {
    const teams = projectConfigTeams(JSON.parse(await readFile(join(homedir(), '.webadmin', 'config.json'), 'utf8')))
    if (teams.length) return teams
  } catch { /* no file yet, or unreadable: ask the CLI */ }
  const run = await serial(() => runCli(['team']))
  return run.missing ? null : parseTeams(run.stdout)
}

async function fetchLog(url: string): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LOG_TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'error' })
    if (!res.ok || !res.body) throw new ProxyFailure({ status: 502, error: 'log_fetch_failed', message: `Không tải được file log (HTTP ${res.status}).` })
    const declared = Number(res.headers.get('content-length') ?? 0)
    if (declared > MAX_LOG_BYTES) throw new ProxyFailure({ status: 413, error: 'log_too_large', message: 'File log nặng hơn 30 MB.' })
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_LOG_BYTES) {
        await reader.cancel()
        throw new ProxyFailure({ status: 413, error: 'log_too_large', message: 'File log nặng hơn 30 MB.' })
      }
      chunks.push(value)
    }
    return Buffer.concat(chunks).toString('utf8')
  } catch (err) {
    if (err instanceof ProxyFailure) throw err
    throw new ProxyFailure({ status: 502, error: 'log_fetch_failed', message: controller.signal.aborted ? 'Tải file log quá lâu (60 giây).' : 'Không tải được file log. Kiểm tra mạng/VPN.' })
  } finally {
    clearTimeout(timer)
  }
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  response.end(JSON.stringify(body))
}
const sendError = (response: ServerResponse, e: ProxyError) => send(response, e.status, { success: false, error: e.error, message: e.message })

export interface RouteResult { status: number, body: unknown }
const reply = (status: number, body: unknown): RouteResult => ({ status, body })
const replyError = (e: ProxyError): RouteResult => ({ status: e.status, body: { success: false, error: e.error, message: e.message } })

/**
 * One proxy route, without HTTP: the page reaches it through handleWebadmin(), the local AI tools call it directly.
 * Never throws: failures come back as an error body.
 */
export async function webadminRoute(route: string, params: URLSearchParams): Promise<RouteResult> {
  const url = { searchParams: params }
  try {
    if (route === '/status') {
      const status = await serial(readStatus)
      return reply(200, { success: true, ...status })
    }
    if (route === '/feedback') {
      const q = parseListQuery(url.searchParams)
      if (!q.ok) return replyError(q)
      if (!q.teams.length && !q.kind && !q.apps.length) return reply(200, { success: true, env: q.env, ...projectList(await runInEnv(q.env, q.args)) })
      // The CLI filters one appId at a time and has no "written by a person": read the matching rows, filter and page here.
      // A few apps: ask the CLI for each (both id spellings), so a long range stays whole; more: one read of the range
      const apps = await appsOfTeams(q.env, q.teams)
      const picked = q.apps.length ? new Set(q.apps) : null
      let all: { rows: FeedbackRow[], complete: boolean }
      if (picked && picked.size <= 3) {
        const merged = new Map<string, FeedbackRow>()
        let complete = true
        for (const key of picked) for (const id of scanAppIds(key)) {
          const one = await readAll(q.env, q.from, q.to, [...q.filterArgs, `--appId=${id}`])
          complete &&= one.complete
          for (const row of one.rows) merged.set(row.autoId, row)
        }
        all = { rows: [...merged.values()].sort((a, b) => b.time.localeCompare(a.time)), complete }
      } else {
        all = await readAll(q.env, q.from, q.to, q.filterArgs)
      }
      const rows = all.rows.filter(row => (!apps || inTeam(apps)(row)) && (!picked || picked.has(appKey(row.miniAppId))) && (!q.kind || (q.kind === 'auto') === isAutoError(row)))
      const start = (q.page - 1) * q.limit
      return reply(200, { success: true, env: q.env, total: rows.length, page: q.page, pageSize: q.limit, rows: rows.slice(start, start + q.limit), partial: !all.complete })
    }
    if (route === '/teams') {
      const all = await readTeams()
      if (!all) return replyError(MISSING)
      const teams = all.filter(t => t.key !== ALL_APPS_TEAM)
      return reply(200, { success: true, teams })
    }
    if (route === '/stats') {
      // Counts on this machine; only totals go to the browser, never the feedback rows.
      const q = parseRange(url.searchParams)
      if (!q.ok) return replyError(q)
      const teams = parseTeamList(url.searchParams.get('teams'))
      if (!teams) return replyError({ status: 400, error: 'team_invalid', message: 'Cell team không hợp lệ.' })
      const span = q.to - q.from
      const fresh = url.searchParams.get('fresh') === '1'
      const current = await readAll(q.env, q.from, q.to, [], fresh)
      const apps = await appsOfTeams(q.env, teams)
      if (!apps) {
        // The same length of time just before, for "hôm qua 463"
        const previous = projectList(await runInEnv(q.env, statsArgs(q.from - span, q.from, 1, 1)))
        return reply(200, { success: true, env: q.env, teams, total: current.total, previousTotal: previous.total, partial: !current.complete, ...summarize(current.rows) })
      }
      const rows = current.rows.filter(inTeam(apps))
      const previous = await readAll(q.env, q.from - span, q.from, [], fresh)
      return reply(200, {
        success: true, env: q.env, teams, teamApps: apps.size, total: rows.length, previousTotal: previous.rows.filter(inTeam(apps)).length,
        partial: !current.complete || !previous.complete, ...summarize(rows),
      })
    }
    if (route === '/log') {
      const q = parseLogQuery(url.searchParams)
      if (!q.ok) return replyError(q)
      const json = await runInEnv(q.env, q.args)
      const detail = projectDetail(json)
      const logUrl = pickLogUrl(json)
      if (!logUrl) return replyError({ status: 404, error: 'no_log', message: detail.logCount ? 'Link log không thuộc CDN momocdn.net nên không tải.' : 'Feedback này không có file log.' })
      const text = await fetchLog(logUrl)
      return reply(200, { success: true, env: q.env, detail, fileName: logFileName(q.autoId, logUrl), size: Buffer.byteLength(text), text })
    }
    if (route === '/apps') {
      // Every mini app with its team, plus the user's own teams (names, icons) to put first: the Quét log picker
      const env = parseEnv(url.searchParams.get('env'))
      if (!env) return replyError({ status: 400, error: 'env_invalid', message: 'Môi trường phải là uat, staging hoặc production.' })
      const teams = (await readTeams())?.filter(t => t.key !== ALL_APPS_TEAM) ?? []
      return reply(200, { success: true, teams, apps: await allApps(env) })
    }
    if (route === '/scan/list') {
      // autoIds only (newest first): the browser then scans them one by one through /scan/log
      const q = parseScanList(url.searchParams)
      if (!q.ok) return replyError(q)
      // One read of the whole range (cached 2 min) serves any number of apps; a range too big to read whole
      // falls back to asking for each app (both id spellings)
      const byApp = new Map<string, Map<string, FeedbackRow>>(q.apps.map(k => [k, new Map()]))
      let partial = false
      const everything = await readAll(q.env, q.from, q.to)
      if (everything.complete) {
        for (const row of everything.rows) byApp.get(appKey(row.miniAppId))?.set(row.autoId, row)
      } else {
        for (const key of q.apps) {
          for (const id of scanAppIds(key)) {
            const one = await readAll(q.env, q.from, q.to, [`--appId=${id}`])
            partial ||= !one.complete
            for (const row of one.rows) byApp.get(key)!.set(row.autoId, row)
          }
        }
      }
      const apps = q.apps.map(key => {
        const sorted = [...byApp.get(key)!.values()].sort((a, b) => b.time.localeCompare(a.time))
        return { key, total: sorted.length, autoIds: sorted.slice(0, SCAN_MAX_LOGS_PER_APP).map(r => r.autoId) }
      })
      return reply(200, { success: true, env: q.env, apps, partial })
    }
    if (route === '/scan/log') {
      // The log is read here and reduced to ids (refID, blockID, trigger label): no log text or user text leaves
      const q = parseLogQuery(url.searchParams)
      if (!q.ok) return replyError(q)
      const json = await runInEnv(q.env, q.args)
      const detail = projectDetail(json)
      const logUrl = pickLogUrl(json)
      if (!logUrl) return replyError({ status: 404, error: 'no_log', message: 'Feedback này không có file log.' })
      const parsed = parseLog(await fetchLog(logUrl))
      const cns = parsed.entries.length ? analyzeCornerstone(parsed, analyzeLog(parsed).appNames) : null
      const result: ScanLogResult = { autoId: q.autoId, feedbackApp: detail.miniAppId, mounts: cns?.mounts.length ?? 0, groups: cns ? multiRefGroups(cns) : [] }
      return reply(200, { success: true, ...result })
    }
    return replyError({ status: 404, error: 'not_found', message: 'Không có đường dẫn này.' })
  } catch (err) {
    if (err instanceof ProxyFailure) return replyError(err.info)
    return replyError({ status: 500, error: 'proxy_error', message: 'Lỗi proxy Webadmin.' })
  }
}

/** A log with its secrets hidden, line by line as the page's own parser does it, and how many there were. */
export function maskLog(text: string): { text: string, count: number } {
  let count = 0
  const lines = text.split(/(\r?\n)/).map((part, n) => {
    if (n % 2) return part
    const m = maskSecrets(part)
    count += m.count
    return m.text
  })
  return { text: lines.join(''), count }
}

const hide = (text: string): string => maskSecrets(text).text

/** The same answer with secrets hidden in everything people or logs wrote: for App Hub Helper, whose page is a site on the internet. */
export function maskReply(route: string, r: RouteResult): RouteResult {
  if (r.status !== 200) return r
  if (route === '/feedback') {
    const body = r.body as { rows: FeedbackRow[] }
    return { ...r, body: { ...body, rows: body.rows.map(row => ({ ...row, text: hide(row.text) })) } }
  }
  if (route === '/stats') {
    const body = r.body as { groups: Array<{ label: string }> }
    return { ...r, body: { ...body, groups: body.groups.map(g => ({ ...g, label: hide(g.label) })) } }
  }
  if (route === '/log') {
    const body = r.body as { detail: FeedbackDetail, text: string }
    const log = maskLog(body.text)
    const detail = { ...body.detail, text: hide(body.detail.text), errorMessage: hide(body.detail.errorMessage) }
    return { ...r, body: { ...body, detail, text: log.text, masked: log.count } }
  }
  return r
}

/** One request under WEBADMIN_PROXY_PATH (already cut from the URL). pages: App Hub Helper's list of allowed pages. */
export async function handleWebadmin(request: IncomingMessage, response: ServerResponse, pages?: ReadonlySet<string>): Promise<void> {
  const blocked = checkLocalRequest(request.method ?? '', request.headers, pages)
  if (blocked) return sendError(response, blocked)
  const url = new URL(request.url ?? '/', 'http://localhost')
  const route = url.pathname.replace(/\/+$/, '') || '/'
  const result = await webadminRoute(route, url.searchParams)
  const { status, body } = pages ? maskReply(route, result) : result
  send(response, status, body)
}

/** Runs `webadmin <args>` (login, install check…) for the local AI tools, after the person allowed it. */
export async function runWebadmin(args: string[], timeoutMs = CLI_TIMEOUT_MS): Promise<CliRun> {
  return new Promise(resolve => {
    keep(execFile(BIN, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } }, (error, stdout, stderr) => {
      const missing = (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') + (error && !missing && !stderr ? `\n✖ ${error.message}` : ''), missing })
    }))
  })
}

/** Status of the CLI on this machine (installed, logged in, environment). */
export const webadminStatus = (): Promise<CliStatus> => serial(readStatus)

export function webadminProxy(): Plugin {
  // A hook must not return a function: Vite treats it as a middleware that runs after its own.
  const attach = (middlewares: { use: (path: string, fn: (req: IncomingMessage, res: ServerResponse) => void) => unknown }): void => {
    middlewares.use(WEBADMIN_PROXY_PATH, (req, res) => {
      handleWebadmin(req, res).catch(() => sendError(res, { status: 500, error: 'proxy_error', message: 'Lỗi proxy Webadmin.' }))
    })
  }
  return {
    name: 'webadmin-proxy',
    configureServer(server) { attach(server.middlewares) },
    configurePreviewServer(server) { attach(server.middlewares) },
  }
}
