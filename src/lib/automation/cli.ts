// Commands shown on the upload page and the setup guide. The text is agreed with native-widget, which owns the momo-perf CLI.
/** The command once the downloaded package is installed. It carries every case, so it works from any folder. */
export const CLI = 'momo-perf'

/** The package's file name, until the download tells the real version. */
export const CLI_FILE = 'momo-perf-cli-<version>.tgz'
/** The file's SHA-256, until the download tells it. */
export const CLI_HASH = '<sha256>'
/**
 * Any website can put a file with this name in Downloads, and the browser then saves the real one as "… (1).tgz". So this
 * tries each file, and installs only a private copy that has the SHA-256 from App Hub.
 */
export const INSTALL_COMMAND = `for f in ~/Downloads/momo-perf-cli-*.tgz; do cp "$f" "$TMPDIR/momo-perf-cli.tgz" && echo "${CLI_HASH}  $TMPDIR/momo-perf-cli.tgz" | shasum -a 256 -c && { npm install -g --ignore-scripts "$TMPDIR/momo-perf-cli.tgz"; break; }; done`
/** Where the commands keep a result: next to the downloaded package, whatever folder Terminal is in. */
export const RESULT_NAME = 'run1'
const resultFile = (name: string) => `~/Downloads/${name}.jsonl`
export const RESULT_FILE = resultFile(RESULT_NAME)
/** A command from the guide with the file name the reader chose. */
export const withResultName = (command: string, name: string) => command.split(RESULT_FILE).join(resultFile(name))
/** The same command with the SHA-256 of the file that was downloaded; null: it needs the download first. */
export const withCliHash = (command: string, sha256?: string) => (!command.includes(CLI_HASH) ? command : sha256 ? command.split(CLI_HASH).join(sha256) : null)

const CNS_CASES = ['cns.home.zone_first_draw', 'cns.module.load']
const PROMOTION_CASES = ['ph.home.first_content', 'ph.home.full_content', 'ph.tab.switch', 'ph.block.render']
const EXAMPLE_CASE = 'ph.home.first_content'

/** For developers: the CLI that sits inside a repo, run from its root. It only knows the cases that repo has. */
export const CLI_REPOS = {
  'momo-app': { cli: 'node node_modules/@momo-platform/native-widget/momo-perf/cli/bin/momo-perf.js', cases: [...PROMOTION_CASES, ...CNS_CASES], example: EXAMPLE_CASE },
  'native-widget': { cli: 'node momo-perf/cli/bin/momo-perf.js', cases: CNS_CASES, example: 'cns.home.zone_first_draw' },
} as const
export type CliRepo = keyof typeof CLI_REPOS

const source = (repo?: CliRepo) => (repo ? CLI_REPOS[repo] : { cli: CLI, example: EXAMPLE_CASE })

/** The token is a placeholder on purpose: the real one is copied separately, right after it is created. */
export const envCommand = (apiBase: string) => `export MOMO_PERF_TOKEN=<token>\nexport MOMO_PERF_HUB=${apiBase}`
/** What the guide's form fills in. No device: momo-perf takes the only phone connected. No cases: every case. */
export interface MeasureConfig { device: string, cases: string[], repeat: number }
export const MAX_REPEAT = 100

/** A serial, a UDID or an adb address (192.168.1.5:5555). Nothing else may reach a command people paste into a shell. */
export const isDeviceId = (value: string) => /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value)
/** A typed file name without its folder and ending; empty when it would need quoting in a shell. */
export const parseResultName = (value: string) => {
  const name = value.trim().replace(/\.jsonl$/i, '')
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) ? name : ''
}
export const isRepeat = (value: number) => Number.isInteger(value) && value >= 1 && value <= MAX_REPEAT

/** One measurement, kept in a local file. */
export const measureCommand = ({ device, cases, repeat }: MeasureConfig, repo?: CliRepo) =>
  [source(repo).cli, 'run', device && `--device ${device}`, ...cases.map(id => `--case ${id}`), `--repeat ${repeat}`, `--out ${RESULT_FILE}`].filter(Boolean).join(' ')
export const runCommand = (repo?: CliRepo) => `${measureCommand({ device: '<serial>', cases: [source(repo).example], repeat: 10 }, repo)} --upload`
export const uploadCommand = (repo?: CliRepo) => `${source(repo).cli} upload ${RESULT_FILE} --label "UAT build 5.12"`
