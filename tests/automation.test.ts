import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readPerfFile } from '../src/lib/automation/perfFile'
import { defaultMarker, latestByMarker, percentile, samples, statsByType, trendLines } from '../src/lib/automation/stats'
import { segments } from '../src/lib/metrics/chartScale'
import { CLI, CLI_FILE, CLI_HASH, CLI_REPOS, INSTALL_COMMAND, RESULT_FILE, envCommand, isDeviceId, isRepeat, measureCommand, parseResultName, runCommand, uploadCommand, withCliHash, withResultName, type CliRepo } from '../src/lib/automation/cli'
import { casesOf, guideCases, guideLink, guidePlatform, setupGuide, type GuideStep } from '../src/lib/automation/setupGuide'
import { AutomationApiError, cliFileBytes, createAutomationApi, runQueryString, type CliPackage, type MarkerStats, type PerfEvent, type RunSummary } from '../src/lib/automation/client'

const fixture = readFileSync(new URL('./fixtures/momo-perf-ph.jsonl', import.meta.url), 'utf8')
const events = (): PerfEvent[] => readPerfFile(fixture).jsonl.split('\n').map(line => JSON.parse(line))

const stat = (name: string, p50: number, pkg = 'promotion-hub'): MarkerStats => ({ pkg, name, n: 10, p50, p90: p50 * 2, min: 1, max: 999, mean: p50, cvPct: 5 })
const run = (id: string, day: number, plat: 'android' | 'ios', stats?: MarkerStats[]): RunSummary => ({
  id, source: 'cli', status: stats ? 'done' : 'running', pkgs: ['promotion-hub'], plat, device: { model: 'SM-S931B' }, app: null, cases: ['ph.home.first_content'],
  label: null, branch: null, commit: null, iterOk: 10, iterTotal: 10, createdBy: { name: 'A', email: 'a@example.com' },
  startedAt: `2026-12-${String(day).padStart(2, '0')}T03:00:00.000Z`, finishedAt: null, createdAt: '2026-12-16T00:00:00.000Z', stats,
})

test('readPerfFile: a real Promotion Hub run', () => {
  const file = readPerfFile(fixture)
  assert.equal(file.iterations, 6)
  assert.equal(file.iterationsOk, 6)
  assert.equal(file.events, 247)
  assert.equal(file.skipped, 0)
  assert.deepEqual(file.pkgs, ['promotion-hub'])
  assert.deepEqual(file.meta.cases, ['ph.home.first_content', 'ph.block.render'])
  assert.equal(file.meta.plat, 'android')
  assert.equal(file.meta.device?.model, 'SM-S931B')
  assert.equal(file.meta.app?.id, 'vn.momo.platform.test')
  assert.equal(file.meta.startedAt, '2026-12-15T10:38:04.241Z')
  assert.ok(!file.jsonl.includes('"hello"') && !file.jsonl.includes('"meta"'), 'only event lines are sent')
})

test('readPerfFile: counts bad lines, drops the local screenshot path, keeps the error', () => {
  const file = readPerfFile([
    'not json', '[]', '{"v":1,"ev":"other","pkg":"x"}', '{"v":2,"ev":"mark","pkg":"x"}', '',
    JSON.stringify({ v: 1, ev: 'mark', pkg: 'x', name: 'A', attrs: { long: 'y'.repeat(9000) } }),
    JSON.stringify({ v: 1, ev: 'run', pkg: 'x', case: 'c', iter: 1, ok: false, error: 'timeout', shot: '/Users/someone/out-c-1.png' }),
  ].join('\r\n'))
  assert.equal(file.skipped, 5)
  assert.equal(file.iterations, 1)
  assert.equal(file.iterationsOk, 0)
  assert.ok(!file.jsonl.includes('/Users/'))
  assert.equal(JSON.parse(file.jsonl).error, 'timeout')
})

test('readPerfFile: refuses a file with no events, or too many', () => {
  assert.throws(() => readPerfFile('hello\nworld'), /không có sự kiện/)
  const line = '{"v":1,"ev":"mark","pkg":"x","name":"A"}\n'
  assert.throws(() => readPerfFile(line.repeat(50_001)), /quá giới hạn/)
  // 4.6 MB raw, over 5 MB once its quotes are escaped in the request body
  const big = JSON.stringify({ v: 1, ev: 'mark', pkg: 'x', name: 'A', attrs: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, 'v'])) }) + '\n'
  const file = big.repeat(Math.floor(4.6 * 1024 * 1024 / big.length))
  assert.ok(file.length < 5 * 1024 * 1024)
  assert.throws(() => readPerfFile(file), /quá lớn/)
})

test('percentile interpolates like momo-perf report', () => {
  assert.equal(percentile([1, 2, 3, 4], 50), 2.5)
  assert.equal(percentile([7], 90), 7)
})

test('samples: a mark is measured from the begin event it names', () => {
  const values = samples(events()).filter(s => s.name === 'PromotionHub:Home:FirstContent').map(s => s.ms).sort((a, b) => a - b)
  assert.equal(values.length, 6)
  assert.ok(Math.abs(percentile(values, 50) - 221.3) < 0.1, `P50 was ${percentile(values, 50)}`)
})

test('samples: a mark may start from a mark, and only the first one per start counts', () => {
  const list: PerfEvent[] = [
    { ev: 'mark', pkg: 'a', name: 'Start', id: 1, run: 'r', t: 0 },
    { ev: 'mark', pkg: 'a', name: 'Draw', id: 2, run: 'r', t: 3e6, attrs: { begin: 1 } },
    { ev: 'mark', pkg: 'a', name: 'Draw', id: 3, run: 'r', t: 9e6, attrs: { begin: 1 } },
    { ev: 'mark', pkg: 'a', name: 'Draw', id: 4, run: 'r', t: 9e6, attrs: { begin: 99 } },
  ]
  assert.deepEqual(samples(list).map(s => s.ms), [3])
})

test('contract check values', () => {
  assert.equal(percentile([193.2, 210, 220.8, 233.1, 271.3], 50), 220.8)
  assert.equal(Math.round(percentile([193.2, 210, 220.8, 233.1, 271.3], 90) * 10) / 10, 256)
})

test('samples: the same id in another process or package is another event', () => {
  const list: PerfEvent[] = [
    { ev: 'begin', pkg: 'a', name: 'X', id: 1, run: 'r1', t: 0, attrs: { type: 'one' } },
    { ev: 'begin', pkg: 'a', name: 'X', id: 1, run: 'r2', t: 0, attrs: { type: 'two' } },
    { ev: 'end', pkg: 'a', name: 'X', id: 1, run: 'r1', t: 5e6, ms: 5 },
    { ev: 'mark', pkg: 'b', name: 'Y', id: 2, run: 'r1', t: 5e6, attrs: { begin: 1 } },
  ]
  assert.deepEqual(statsByType(list), [{ name: 'X', type: 'one', n: 1, p50: 5, p90: 5 }])
})

test('statsByType: takes the type from the begin event, slowest first', () => {
  const rows = statsByType(events()).filter(row => row.name === 'PromotionHub:Block:Render')
  assert.equal(rows.reduce((sum, row) => sum + row.n, 0), 76)
  assert.equal(rows[0].type, 'quiz')
  assert.deepEqual(rows.find(row => row.type === 'cornerstone'), { name: 'PromotionHub:Block:Render', type: 'cornerstone', n: 3, p50: 611.3, p90: 648.4 })
})

test('latestByMarker: newest run wins per platform and keeps the one before', () => {
  const runs = [run('old', 1, 'android', [stat('M', 300)]), run('new', 3, 'android', [stat('M', 200), stat('Z', 1, 'native-widget')]), run('ios', 2, 'ios', [stat('M', 100)]), run('unfinished', 4, 'android')]
  const rows = latestByMarker(runs, 'promotion-hub')
  assert.deepEqual(rows.map(row => [row.plat, row.run.id, row.stats.p50, row.previous?.p50]), [['android', 'new', 200, 300], ['ios', 'ios', 100, undefined]])
  assert.equal(latestByMarker(runs).length, 3)
})

test('trendLines: oldest first, one pair of lines per platform', () => {
  const lines = trendLines([run('b', 3, 'android', [stat('M', 200)]), run('a', 1, 'android', [stat('M', 300)]), run('c', 2, 'ios', [stat('M', 100)])], 'M')
  assert.deepEqual(lines.map(line => [line.plat, line.stat, line.points.map(p => p.v)]), [
    ['android', 'p50', [300, 200]], ['android', 'p90', [600, 400]], ['ios', 'p50', [100]], ['ios', 'p90', [200]],
  ])
})

test('trend chart: runs days apart stay one line', () => {
  const hour = 36e5
  const points = [0, 1, 2, 3, 200].map(h => ({ t: h * hour, v: 1 }))
  assert.equal(segments(points).length, 2)
  assert.equal(segments(points, Infinity).length, 1)
})

test('defaultMarker prefers time to first content', () => {
  assert.equal(defaultMarker(['PromotionHub:Block:Render', 'PromotionHub:Home:FirstContent']), 'PromotionHub:Home:FirstContent')
  assert.equal(defaultMarker(['A', 'B']), 'A')
  assert.equal(defaultMarker([]), '')
})

test('CLI text: token only through the environment', () => {
  assert.match(envCommand('https://hub.example/api/automation'), /MOMO_PERF_TOKEN=<token>\nexport MOMO_PERF_HUB=https:\/\/hub\.example\/api\/automation/)
  for (const repo of [undefined, ...Object.keys(CLI_REPOS) as CliRepo[]]) assert.ok(!`${runCommand(repo)}${uploadCommand(repo)}`.includes('token'))
})

// Copied from native-widget/momo-perf: cases/benchmark-cases.json there and in promotion-hub, flags in cli/bin/momo-perf.js
const CNS_IDS = ['cns.home.zone_first_draw', 'cns.module.load']
const REPO_CASE_IDS: Record<CliRepo, string[]> = {
  'momo-app': [...CNS_IDS, 'ph.home.first_content', 'ph.home.full_content', 'ph.tab.switch', 'ph.block.render'],
  'native-widget': CNS_IDS,
}
const FLAGS: Record<string, string[]> = {
  devices: [], '--help': [], record: ['device', 'cases', 'out', 'logcat'], report: ['cases', 'json'], upload: ['hub', 'label'],
  run: ['device', 'case', 'repeat', 'app', 'out', 'cases', 'logcat', 'dry-run', 'plat', 'upload', 'hub', 'label'],
}
/** Without a repo: the installed command, which carries every case. */
function checkCli(command: string, repo?: CliRepo) {
  const prefix = `${repo ? CLI_REPOS[repo].cli : CLI} `
  assert.ok(command.startsWith(prefix), command)
  const [name, ...args] = command.slice(prefix.length).split(/\s+/)
  assert.ok(name in FLAGS, `unknown command ${name}`)
  for (const [, flag] of args.join(' ').matchAll(/--([\w-]+)/g)) assert.ok(FLAGS[name].includes(flag), `${name} has no --${flag}`)
  const ids = [...command.matchAll(/--case (\S+)/g)].map(match => match[1])
  for (const id of ids) assert.ok(REPO_CASE_IDS[repo ?? 'momo-app'].includes(id), `${repo ?? CLI} has no case ${id}`)
  return ids
}

test('upload page: the default commands use the installed momo-perf', () => {
  assert.deepEqual(checkCli(runCommand()), ['ph.home.first_content'])
  checkCli(uploadCommand())
})

test('upload page: each repo shows a case that repo has', () => {
  for (const repo of Object.keys(CLI_REPOS) as CliRepo[]) {
    assert.deepEqual([...CLI_REPOS[repo].cases].sort(), [...REPO_CASE_IDS[repo]].sort())
    assert.equal(checkCli(runCommand(repo), repo).length, 1)
    checkCli(uploadCommand(repo), repo)
  }
  assert.match(runCommand('native-widget'), /--case cns\.home\.zone_first_draw /)
  assert.match(runCommand('momo-app'), /--case ph\.home\.first_content /)
})

test('measure form: starts with every Promotion Hub case, 5 rounds, any phone; each field adds its flag', () => {
  const ph = ['ph.home.first_content', 'ph.home.full_content', 'ph.tab.switch', 'ph.block.render']
  assert.deepEqual(casesOf('promotion-hub').sort(), [...ph].sort())
  assert.deepEqual(casesOf('native-widget').sort(), [...CNS_IDS].sort())
  for (const { sections } of Object.values(setupGuide)) {
    const steps = sections.flatMap(section => section.steps).filter(step => step.measure)
    assert.equal(steps.length, 1)
    const [{ command }] = steps[0].commands!
    assert.deepEqual(checkCli(command).sort(), [...ph].sort())
    assert.match(command, / --repeat 5 --out ~\/Downloads\/run1\.jsonl$/)
    assert.doesNotMatch(command, /--device/)
  }
  assert.equal(measureCommand({ device: '', cases: casesOf(''), repeat: 5 }), 'momo-perf run --repeat 5 --out ~/Downloads/run1.jsonl')
  assert.equal(measureCommand({ device: 'RF123', cases: ['ph.tab.switch'], repeat: 3 }), 'momo-perf run --device RF123 --case ph.tab.switch --repeat 3 --out ~/Downloads/run1.jsonl')
})

test('measure form: the file name follows into the later steps, only when a shell needs no quotes', () => {
  assert.equal(withResultName(`momo-perf report ${RESULT_FILE}`, 'uat-5.20'), 'momo-perf report ~/Downloads/uat-5.20.jsonl')
  assert.equal(withResultName('momo-perf devices', 'uat'), 'momo-perf devices')
  assert.equal(parseResultName(' uat_2.jsonl '), 'uat_2')
  for (const name of ['', '   ', 'lần 1', 'a b', '../x', 'a/b', '$(ls)', 'a;ls', '-x', '.jsonl']) assert.equal(parseResultName(name), '', name)
})

test('setup guide: every step reads the result where the measure step wrote it', () => {
  for (const { sections } of Object.values(setupGuide)) {
    const commands = sections.flatMap(section => section.steps).flatMap(step => step.commands ?? []).map(item => item.command)
    const files = commands.flatMap(command => command.match(/\S*\.jsonl/g) ?? [])
    assert.ok(files.length >= 4)
    for (const file of files) assert.equal(file, '~/Downloads/run1.jsonl')
  }
})

test('measure form: only a plain id and a whole number of rounds reach the command', () => {
  for (const id of ['RFCY0000000', '00008110-0012006800000000', '192.168.1.5:5555', 'emulator-5554']) assert.ok(isDeviceId(id), id)
  for (const id of ['', '<serial>', 'a b', 'a;ls', '$(ls)', '--upload', '`ls`']) assert.ok(!isDeviceId(id), id)
  for (const count of [1, 5, 100]) assert.ok(isRepeat(count))
  for (const count of [0, -1, 2.5, 101, NaN]) assert.ok(!isRepeat(count))
})

test('setup guide: both platforms, every step has its check, every momo-perf command is valid', () => {
  assert.deepEqual(Object.keys(setupGuide), ['android', 'ios'])
  for (const { sections, errors } of Object.values(setupGuide)) {
    assert.equal(new Set(sections.map(section => section.id)).size, sections.length)
    const steps: GuideStep[] = sections.flatMap(section => section.steps)
    for (const step of steps) assert.ok(step.todo.length && step.ok, step.title)
    const commands = [...steps, ...errors].flatMap(item => item.commands ?? []).map(item => item.command)
    const cli = commands.filter(command => command.startsWith(`${CLI} `))
    assert.ok(cli.length)
    for (const command of cli) checkCli(command)
    assert.ok(errors.length)
  }
  assert.deepEqual(guideCases.map(item => item.id).sort(), [...REPO_CASE_IDS['momo-app']].sort())
})

const TOOLS = [CLI, 'node', 'npm', 'brew', 'adb', 'idevice_id', 'iproxy', 'xcodebuild', 'appium', 'curl', 'lsof', 'open', 'cd', 'mkdir', 'echo', 'source', 'for']
test('setup guide: works without a repo, every command line starts with a known tool', () => {
  const text = JSON.stringify(setupGuide)
  assert.doesNotMatch(text, /momo-app|@momo-platform|momo-perf\.js|npx/)
  for (const { sections, errors } of Object.values(setupGuide)) {
    for (const { command } of [...sections.flatMap(section => section.steps), ...errors].flatMap(item => item.commands ?? [])) {
      for (const line of command.replace(/\\\n/g, ' ').split('\n')) assert.ok(TOOLS.includes(line.split(' ')[0]), line)
    }
  }
})

test('setup guide: plain data, so another reader can use it', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(setupGuide)), setupGuide)
})

test('setup guide: install step downloads the package, errors cover a failed install', () => {
  for (const { sections, errors } of Object.values(setupGuide)) {
    const install = sections[0].steps.filter(step => step.download)
    assert.equal(install.length, 1)
    assert.equal(install[0].download!.file, CLI_FILE)
    assert.deepEqual(install[0].commands!.map(item => item.command), [INSTALL_COMMAND, 'momo-perf --help'])
    for (const symptom of ['EACCES: permission denied', 'command not found: momo-perf']) assert.ok(errors.some(error => error.symptom === symptom), symptom)
  }
  assert.equal(withCliHash(INSTALL_COMMAND), null)
  assert.ok(!withCliHash(INSTALL_COMMAND, 'ab12')!.includes(CLI_HASH))
  assert.equal(withCliHash('momo-perf --help'), 'momo-perf --help')
  // No other way to install it in the guide
  for (const line of JSON.stringify(setupGuide).match(/npm install -g[^,]*/g)!) assert.ok(!/momo-perf/.test(line) || line.includes('--ignore-scripts'), line)
})

test('install command: only the file with the right sha256 is installed, whatever its name', { skip: process.platform !== 'darwin' }, () => {
  const good = Buffer.from('real')
  const command = withCliHash(INSTALL_COMMAND, createHash('sha256').update(good).digest('hex'))!
  const run = (files: Record<string, string | Buffer>) => {
    const home = mkdtempSync(join(tmpdir(), 'momo-perf-'))
    try {
      for (const dir of ['Downloads', 'bin', 'tmp']) mkdirSync(join(home, dir))
      for (const [name, data] of Object.entries(files)) writeFileSync(join(home, 'Downloads', name), data)
      // Stands in for npm: notes what it was asked to install
      writeFileSync(join(home, 'bin/npm'), '#!/bin/sh\necho "$*" >> "$HOME/args"\nfor last; do :; done\ncat "$last" >> "$HOME/installed"\n', { mode: 0o755 })
      spawnSync('/bin/zsh', ['-f', '-c', command], { env: { HOME: home, TMPDIR: join(home, 'tmp'), PATH: `${home}/bin:/usr/bin:/bin` } })
      const read = (name: string) => (existsSync(join(home, name)) ? readFileSync(join(home, name), 'utf8') : '')
      return { installed: read('installed'), args: read('args') }
    } finally { rmSync(home, { recursive: true, force: true }) }
  }
  const name = 'momo-perf-cli-0.2.0.tgz'
  assert.match(run({ [name]: good }).args, /^install -g --ignore-scripts \S+\n$/)
  assert.equal(run({ 'momo-perf-cli-0.1.0.tgz': 'planted', [name]: 'planted', 'momo-perf-cli-0.2.0 (1).tgz': good }).installed, 'real')
  assert.equal(run({ [name]: good, 'momo-perf-cli-0.2.0 (1).tgz': good }).installed, 'real')
  assert.equal(run({ [name]: 'planted', 'momo-perf-cli-$(touch x);.tgz': 'planted' }).installed, '')
  assert.equal(run({}).installed, '')
})

test('setup guide: each platform only shows its own tools, ids stay placeholders', () => {
  const commandsOf = (plat: 'android' | 'ios') => setupGuide[plat].sections.flatMap(section => section.steps).flatMap(step => step.commands ?? []).map(item => item.command).join('\n')
  const android = commandsOf('android')
  const ios = commandsOf('ios')
  assert.ok(android.includes('adb devices') && !/idevice|iproxy|xcode/i.test(android))
  assert.ok(ios.includes('idevice_id -l') && ios.includes(' record ') && ios.includes(' run ') && !/\badb\b/.test(ios))
  for (const [, id] of `${android}\n${ios}`.matchAll(/--device (\S+)/g)) assert.match(id, /^<(serial|UDID)>$/)
  for (const [, id] of ios.matchAll(/(?:-u |id=|DEVELOPMENT_TEAM=)([^\s']+)/g)) assert.match(id, /^<(UDID|TEAM_ID)>$/)
})

test('setup guide: ?plat= picks the platform, Android when missing or unknown', () => {
  const open = (link: string) => guidePlatform(new URL(link, 'https://hub.example').searchParams.get('plat'))
  assert.equal(open('/automation/guide?plat=ios'), 'ios')
  assert.equal(open('/automation/guide?plat=android'), 'android')
  assert.equal(open('/automation/guide'), 'android')
  assert.equal(open('/automation/guide?plat=windows'), 'android')
  assert.equal(open(guideLink('ios')), 'ios')
  assert.equal(guideLink(''), '/automation/guide')
})

const realFetch = globalThis.fetch
const automationApi = createAutomationApi(() => 'https://hub.example/api/automation', () => 'session-1')
afterEach(() => { globalThis.fetch = realFetch })

function fakeServer(respond: () => Response) {
  const calls: { url: string, init?: RequestInit }[] = []
  globalThis.fetch = (async (url: string, init?: RequestInit) => { calls.push({ url, init }); return respond() }) as typeof fetch
  return calls
}

test('api: builds the query without empty filters', async () => {
  assert.equal(runQueryString({ pkg: 'promotion-hub', plat: '', case: undefined, limit: 5 }), '?pkg=promotion-hub&limit=5')
  const calls = fakeServer(() => Response.json({ runs: [] }))
  await automationApi.runs({ limit: 5 })
  assert.equal(calls[0].url, 'https://hub.example/api/automation/runs?limit=5')
  assert.equal((calls[0].init!.headers as Record<string, string>).Authorization, 'Bearer session-1')
})

test('api: import is sent once, with jsonl and meta', async () => {
  const calls = fakeServer(() => Response.json({ id: 'r1' }))
  assert.deepEqual(await automationApi.importRun('{}', { tool: 'momo-perf' }), { id: 'r1' })
  assert.equal(calls.length, 1)
  assert.deepEqual(JSON.parse(calls[0].init!.body as string), { jsonl: '{}', meta: { tool: 'momo-perf' } })
})

test('api: English errors of the shared server are shown in Vietnamese, the module’s own text is kept', async () => {
  const messageFor = async (status: number, error: string) => {
    fakeServer(() => Response.json({ error }, { status }))
    return automationApi.runs().then(() => '', (e: Error) => e.message)
  }
  assert.match(await messageFor(429, 'Too many requests'), /quá nhiều yêu cầu/)
  assert.match(await messageFor(413, 'Request body too large'), /quá lớn/)
  assert.equal(await messageFor(413, 'Tối đa 50000 dòng mỗi lần chạy'), 'Tối đa 50000 dòng mỗi lần chạy')
  assert.equal(await messageFor(503, 'Chưa chạy migration automation'), 'Chưa chạy migration automation')
})

test('api: 204 is fine, errors carry the server message, a lost connection is not retried', async () => {
  fakeServer(() => new Response(null, { status: 204 }))
  assert.equal(await automationApi.revokeToken('t1'), undefined)
  fakeServer(() => Response.json({ error: 'Tối đa 5 token.' }, { status: 409 }))
  await assert.rejects(automationApi.createToken('x'), (e: AutomationApiError) => e.status === 409 && e.message === 'Tối đa 5 token.')
  const calls = fakeServer(() => { throw new TypeError('network') })
  await assert.rejects(automationApi.importRun('{}', { tool: 'momo-perf' }), (e: AutomationApiError) => e.status === 0)
  assert.equal(calls.length, 1)
})

const cliBytes = Buffer.from([0x1f, 0x8b, 0, 255, 128, 10])
const cliPackage = (patch: Partial<CliPackage> = {}): CliPackage => ({
  name: 'momo-perf-cli-0.2.0.tgz', version: '0.2.0', size: cliBytes.length, data: cliBytes.toString('base64'),
  sha256: createHash('sha256').update(cliBytes).digest('hex'), ...patch,
})

test('momo-perf download: a good file gives back the same bytes', async () => {
  const calls = fakeServer(() => Response.json(cliPackage()))
  const pack = await automationApi.cli()
  assert.equal(calls[0].url, 'https://hub.example/api/automation/cli')
  assert.equal(calls[0].init?.method, undefined)
  assert.deepEqual(Buffer.from(await cliFileBytes(pack)), cliBytes)
})

test('momo-perf download: a wrong sha256, broken base64 or unsafe name is refused', async () => {
  for (const patch of [{ sha256: '0'.repeat(64) }, { data: cliBytes.subarray(1).toString('base64') }, { data: '***' }, { name: '../x.tgz' }, { name: 'a.tgz; rm x.tgz' }, { name: '-g.tgz' }]) {
    await assert.rejects(cliFileBytes(cliPackage(patch)), /bị hỏng nên chưa được lưu/, JSON.stringify(patch))
  }
})

test('momo-perf download: 503 says the server has no file yet', async () => {
  fakeServer(() => Response.json({ message: 'Service Unavailable' }, { status: 503 }))
  await assert.rejects(automationApi.cli(), (e: AutomationApiError) => e.status === 503 && /chưa có file cài momo-perf/.test(e.message))
})
