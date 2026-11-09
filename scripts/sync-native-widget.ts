/**
 * Đồng bộ tài liệu từ repo native-widget vào tool.
 *
 *   npm run sync:native-widget -- --ref v1.1.0                 # đọc từ git tag/branch/commit
 *   npm run sync:native-widget -- --source <dir>               # đọc từ working tree
 *   npm run sync:native-widget -- --ref v1.1.0 --check         # chỉ kiểm tra, không ghi file
 *
 * Danh sách file nguồn lấy từ `docs/sync-manifest.json` của native-widget. Đường dẫn đích
 * do tool sở hữu (FIXED_TARGETS bên dưới); id chưa có đích chỉ bị bỏ qua. Không bao giờ hạ version:
 * xem --allow-downgrade.
 * Xem docs/sync-native-widget.md.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const DEFAULT_REPO = '/Users/bin/Documents/native-widget'
export const MANIFEST_SOURCE = 'docs/sync-manifest.json'
export const SUPPORTED_FORMAT = 1

export interface SyncDoc {
  id: string
  source: string
  kind: 'spec' | 'component' | 'integration' | 'reference'
  documentVersion?: string
}

export interface SyncManifest {
  formatVersion: number
  package?: string
  /** Version package native-widget lúc sinh manifest (thông tin, script bỏ qua) */
  version?: string
  specVersion?: string
  docs: SyncDoc[]
}

export interface Planned {
  id: string
  kind: SyncDoc['kind']
  source: string
  targets: string[]
  content: string
  documentVersion?: string
}

export const COMPONENT_PREFIX = 'sdui-'

/** `sdui-pageIndicator` → `pageIndicator` */
export const componentType = (id: string) => id.slice(COMPONENT_PREFIX.length)

/** Đích cố định của các id không phải component, tính từ gốc repo tool. */
const FIXED_TARGETS: Record<string, string[]> = {
  'sdui-spec': ['docs/sdui/sdui-spec.md'],
  'integration-guide': ['docs/integration/native-kmm.md', 'public/docs/native-kmm.md'],
}

export function validateManifest(raw: unknown): SyncManifest {
  const m = raw as Partial<SyncManifest> | null
  if (!m || typeof m !== 'object' || !Array.isArray(m.docs)) {
    throw new Error(`${MANIFEST_SOURCE} không hợp lệ: thiếu mảng "docs"`)
  }
  if (m.formatVersion !== SUPPORTED_FORMAT) {
    throw new Error(`${MANIFEST_SOURCE} formatVersion=${String(m.formatVersion)}, script chỉ hỗ trợ ${SUPPORTED_FORMAT}`)
  }
  const seen = new Set<string>()
  for (const doc of m.docs) {
    if (!doc || typeof doc.id !== 'string' || typeof doc.source !== 'string') {
      throw new Error(`${MANIFEST_SOURCE}: mỗi doc cần "id" và "source" dạng string`)
    }
    if (seen.has(doc.id)) throw new Error(`${MANIFEST_SOURCE}: trùng id "${doc.id}"`)
    seen.add(doc.id)
    if (doc.source.startsWith('/') || doc.source.split('/').includes('..')) {
      throw new Error(`${MANIFEST_SOURCE}: source "${doc.source}" phải là đường dẫn tương đối trong repo`)
    }
  }
  return m as SyncManifest
}

/** Đường dẫn đích (tương đối gốc tool) của một doc, hoặc null nếu id không được hỗ trợ. */
export function targetsFor(doc: SyncDoc, componentFiles: Map<string, string>): string[] | null {
  if (FIXED_TARGETS[doc.id]) return FIXED_TARGETS[doc.id]
  if (doc.kind === 'component' && doc.id.startsWith(COMPONENT_PREFIX)) {
    const file = componentFiles.get(componentType(doc.id))
    return file ? [`docs/sdui/${file}`] : null
  }
  return null
}

/** type → file (vd. pageIndicator → components/page-indicator.md) từ docs/sdui/manifest.json của tool. */
export function componentFilesOf(sduiManifest: { components: { id: string; file: string }[] }): Map<string, string> {
  return new Map(sduiManifest.components.map(c => [c.id, c.file]))
}

/** Cập nhật specVersion + documentVersion bằng thay thế theo dòng để giữ nguyên định dạng file. */
export function applyVersions(manifestText: string, specVersion: string | undefined, versions: Map<string, string>): string {
  let out = manifestText
  if (specVersion) out = out.replace(/("specVersion":\s*")[^"]*(")/, `$1${specVersion}$2`)
  return out
    .split('\n')
    .map(line => {
      const id = /"id":\s*"([^"]+)"/.exec(line)?.[1]
      const version = id ? versions.get(id) : undefined
      return version ? line.replace(/("documentVersion":\s*")[^"]*(")/, `$1${version}$2`) : line
    })
    .join('\n')
}

export type Reader = (source: string) => string

export function gitReader(repo: string, ref: string): Reader {
  return source => execFileSync('git', ['-C', repo, 'show', `${ref}:${source}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 })
}

export function dirReader(dir: string): Reader {
  return source => readFileSync(join(dir, source), 'utf8')
}

export interface Plan {
  manifest: SyncManifest
  files: Planned[]
  skipped: string[]
  /** Component của tool mà nguồn không có: giữ nguyên, chỉ báo cáo. */
  missing: string[]
  /** Doc có version thấp hơn bản của tool: bị chặn trừ khi --allow-downgrade. */
  downgrades: string[]
  sduiManifestText: string
}

/** So sánh phần số của version ("1.1.1", "1.0.4-rc.9" → [1,0,4]); null nếu không đọc được. */
export function compareVersion(a: string, b: string): number | null {
  const parse = (v: string) => (/^\d+(\.\d+)*/.exec(v.trim())?.[0] ?? '').split('.').filter(Boolean).map(Number)
  const [pa, pb] = [parse(a), parse(b)]
  if (!pa.length || !pb.length) return null
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d
  }
  return 0
}

interface SduiManifest {
  specVersion?: string
  components: { id: string; file: string; documentVersion?: string }[]
}

export function findDowngrades(files: Planned[], manifest: SyncManifest, sdui: SduiManifest): string[] {
  const out: string[] = []
  const check = (label: string, incoming: string | undefined, current: string | undefined) => {
    if (!incoming || !current) return
    const cmp = compareVersion(incoming, current)
    if (cmp !== null && cmp < 0) out.push(`${label}: nguồn ${incoming} < tool ${current}`)
  }
  for (const file of files) {
    if (file.id === 'sdui-spec') check('sdui-spec', file.documentVersion ?? manifest.specVersion, sdui.specVersion)
    else if (file.kind === 'component') check(file.id, file.documentVersion, sdui.components.find(c => c.id === componentType(file.id))?.documentVersion)
  }
  return out
}

export function buildPlan(read: Reader, root: string, describe: string, only?: string[]): Plan {
  let rawText: string
  try {
    rawText = read(MANIFEST_SOURCE)
  } catch {
    throw new Error(
      `Không tìm thấy ${MANIFEST_SOURCE} tại ${describe}.\n` +
        'Manifest chỉ có từ các bản native-widget mới; ref cũ hơn chưa hỗ trợ đồng bộ tài liệu. ' +
        'Dùng ref/--source có manifest, hoặc nhờ owner native-widget thêm file này.'
    )
  }
  const manifest = validateManifest(JSON.parse(rawText))
  const sduiPath = join(root, 'docs/sdui/manifest.json')
  const sduiManifestText = readFileSync(sduiPath, 'utf8')
  const sdui: SduiManifest = JSON.parse(sduiManifestText)
  const componentFiles = componentFilesOf(sdui)
  const unknownOnly = (only ?? []).filter(id => !manifest.docs.some(d => d.id === id))
  if (unknownOnly.length) throw new Error(`--only: manifest không có id ${unknownOnly.join(', ')}`)

  const files: Planned[] = []
  const skipped: string[] = []
  for (const doc of manifest.docs.filter(d => !only || only.includes(d.id))) {
    const targets = targetsFor(doc, componentFiles)
    if (!targets) {
      skipped.push(doc.id)
      continue
    }
    let content: string
    try {
      content = read(doc.source)
    } catch {
      throw new Error(`Manifest liệt kê "${doc.id}" nhưng không đọc được ${doc.source} tại ${describe}`)
    }
    files.push({ id: doc.id, kind: doc.kind, source: doc.source, targets, content, documentVersion: doc.documentVersion })
  }
  const listed = new Set(manifest.docs.map(d => d.id))
  const missing = only ? [] : sdui.components.filter(c => !listed.has(`${COMPONENT_PREFIX}${c.id}`)).map(c => c.id)
  const hasSpec = files.some(f => f.id === 'sdui-spec')
  return {
    manifest: hasSpec ? manifest : { ...manifest, specVersion: undefined },
    files,
    skipped,
    missing,
    downgrades: findDowngrades(files, manifest, sdui),
    sduiManifestText,
  }
}

export interface Change {
  path: string
  content: string
}

/** Danh sách file sẽ khác sau khi đồng bộ (file thiếu cũng tính là drift). */
export function diffPlan(plan: Plan, root: string): Change[] {
  const changes: Change[] = []
  for (const file of plan.files) {
    for (const target of file.targets) {
      const abs = join(root, target)
      if (!existsSync(abs) || readFileSync(abs, 'utf8') !== file.content) changes.push({ path: target, content: file.content })
    }
  }
  const versions = new Map<string, string>()
  for (const file of plan.files) {
    if (file.kind === 'component' && file.documentVersion) versions.set(componentType(file.id), file.documentVersion)
  }
  const nextManifest = applyVersions(plan.sduiManifestText, plan.manifest.specVersion, versions)
  if (nextManifest !== plan.sduiManifestText) changes.push({ path: 'docs/sdui/manifest.json', content: nextManifest })
  return changes
}

export function writeChanges(changes: Change[], root: string): void {
  for (const change of changes) {
    const abs = join(root, change.path)
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, change.content)
  }
}

interface Args {
  ref?: string
  source?: string
  repo: string
  check: boolean
  allowDowngrade: boolean
  only?: string[]
  /** Gốc repo tool để đọc/ghi; mặc định là repo này. Dùng để thử trên bản copy. */
  target?: string
}

export function parseArgs(argv: string[]): Args {
  const args: Args = { repo: DEFAULT_REPO, check: false, allowDowngrade: false }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    const value = () => {
      const next = argv[++i]
      if (!next || next.startsWith('--')) throw new Error(`${flag} cần một giá trị`)
      return next
    }
    if (flag === '--ref') args.ref = value()
    else if (flag === '--source') args.source = resolve(value())
    else if (flag === '--repo') args.repo = resolve(value())
    else if (flag === '--check') args.check = true
    else if (flag === '--allow-downgrade') args.allowDowngrade = true
    else if (flag === '--only') args.only = value().split(',')
    else if (flag === '--target') args.target = resolve(value())
    else throw new Error(`Tham số không hợp lệ: ${flag}`)
  }
  if (!!args.ref === !!args.source) throw new Error('Cần đúng một trong --ref <tag> hoặc --source <thư mục>')
  return args
}

function main(): number {
  let args: Args
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (err) {
    console.error(`${(err as Error).message}\nDùng: sync-native-widget (--ref <tag> | --source <dir>) [--repo <dir>] [--check] [--only id,id] [--allow-downgrade] [--target <dir>]`)
    return 2
  }
  const root = args.target ?? resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const describe = args.ref ? `${args.repo} @ ${args.ref}` : args.source!
  try {
    const read = args.ref ? gitReader(args.repo, args.ref) : dirReader(args.source!)
    const plan = buildPlan(read, root, describe, args.only)
    for (const id of plan.skipped) console.warn(`Bỏ qua ${id}: tool chưa có đích cho id này`)
    if (plan.missing.length) console.warn(`Nguồn không có component: ${plan.missing.join(', ')} (giữ nguyên bản của tool)`)
    if (plan.downgrades.length && !args.allowDowngrade) {
      console.error(`Từ chối đồng bộ: nguồn ${describe} có version thấp hơn tool:`)
      for (const line of plan.downgrades) console.error(`  ${line}`)
      console.error('Dùng nguồn mới hơn, --only <id> để chỉ lấy doc cần, hoặc --allow-downgrade nếu cố ý.')
      return args.check ? 1 : 2
    }
    const changes = diffPlan(plan, root)
    if (args.check) {
      if (!changes.length) {
        console.log(`Không có drift (${plan.files.length} doc, nguồn ${describe}).`)
        return 0
      }
      console.error(`Drift so với ${describe}:`)
      for (const change of changes) console.error(`  ${change.path}`)
      console.error('Chạy lại không có --check để đồng bộ.')
      return 1
    }
    writeChanges(changes, root)
    console.log(changes.length ? `Đã ghi ${changes.length} file từ ${describe}:` : `Đã đồng bộ sẵn (${describe}).`)
    for (const change of changes) console.log(`  ${change.path}`)
    return 0
  } catch (err) {
    console.error((err as Error).message)
    return 2
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main())
