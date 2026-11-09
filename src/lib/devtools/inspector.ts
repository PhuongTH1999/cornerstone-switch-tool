/**
 * Inspector: phân tích response của onRequestCornerStone và cho biết widget sẽ hiển thị hay trống.
 * Quy tắc theo "layout response contract" C1 của native-widget (main, v1.1.0-rc.3): mô tả hành vi của code,
 * chưa chạy trên thiết bị. Hàm thuần, không lưu và không gửi dữ liệu đi đâu.
 */
import manifest from '../../../docs/sdui/manifest.json'
import { SDUIValidator } from '../../renderers/sdui/validator'

export type InspectPlatform = 'android' | 'ios' | 'kmm-android' | 'kmm-ios'

export const PLATFORM_LABELS: Record<InspectPlatform, string> = {
  android: 'Android (native)',
  ios: 'iOS (native)',
  'kmm-android': 'KMM · Android',
  'kmm-ios': 'KMM · iOS',
}

export interface InspectInput {
  text: string
  refId: string
  blockId: string
  platform: InspectPlatform
  showFloatingIcon: boolean
  /** param `type` (chỉ masthead_banner có tác dụng) */
  type: string
  /** param `defaultImage` (masthead) */
  defaultImage: string
  /** iOS native: caller có truyền thêm key ref_id không */
  passRefIdKey: boolean
}

export const emptyInspectInput = (): InspectInput => ({
  text: '', refId: '', blockId: '', platform: 'android', showFloatingIcon: false, type: '', defaultImage: '', passRefIdKey: true,
})

export const IOS_DEFAULT_BLOCK_ID = 'HomeScreen_HomeNative_block_0'
export const ERROR_NAMES: Record<number, string> = { 204: 'EMPTY', 408: 'TIMEOUT', 500: 'SERVER', 520: 'UNKNOWN', 599: 'NETWORK' }

const TEMPLATE_TYPES = [
  'INFO_WIDGET', 'COLLECTION_BLOCK_WIDGET', 'RATING_WIDGET', 'PROGRESS_WIDGET', 'IMAGE_WIDGET', 'ENGAGE_WIDGET',
  'INFO_ACTIVATION_WIDGET', 'INSIGHT_WIDGET', 'GROUP_WIDGET', 'SERVICE_GROUP_WIDGET', 'SDUI_WIDGET',
]

/** Component SDUI mà tool biết (docs/sdui/manifest.json) */
const SDUI_TYPES: string[] = manifest.components.map(c => c.id)

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isIOSPlatform = (p: InspectPlatform) => p === 'ios' || p === 'kmm-ios'

/* ------------------------------ che dữ liệu nhạy cảm ------------------------------ */

const SENSITIVE_KEY = /^(session|session_id|userid|user_id|agent_id|agentid|phone)$/i

export function maskSensitive(value: unknown, path = '$', found: string[] = []): { value: unknown; paths: string[] } {
  if (Array.isArray(value)) return { value: value.map((v, i) => maskSensitive(v, `${path}[${i}]`, found).value), paths: found }
  if (isObj(value)) {
    const out: Obj = {}
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(k) && v !== null && v !== undefined && v !== '') {
        out[k] = '***'
        found.push(`${path}.${k}`)
      } else out[k] = maskSensitive(v, `${path}.${k}`, found).value
    }
    return { value: out, paths: found }
  }
  return { value, paths: found }
}

/** Che text JSON; trả null nếu không parse được hoặc không có gì để che */
export function maskText(text: string): { text: string; paths: string[] } | null {
  try {
    const { value, paths } = maskSensitive(JSON.parse(text))
    return paths.length ? { text: JSON.stringify(value, null, 2), paths } : null
  } catch {
    return null
  }
}

/* ------------------------------ kiểu kết quả ------------------------------ */

export interface BlockInfo {
  index: number
  blockId: string | null
  zoneCount: number | null
  selected: boolean
}

export interface SduiReport {
  ok: boolean
  errors: string[]
  warnings: string[]
}

export interface ZoneInfo {
  index: number
  type: string | null
  templateType: string | null
  renderer: string | null
  renders: boolean
  note: string
  sdui?: SduiReport
}

export interface Verdict {
  renders: boolean
  headline: string
  reasons: string[]
  /** errorCode mà host nhận được ở onLoaded, nếu có */
  errorCode?: number
  /** onLoaded nhận gì */
  callback: string
}

export interface InspectResult {
  parseError?: string
  maskedPaths: string[]
  targetBlockId: string | null
  targetNote: string
  blocks: BlockInfo[]
  nearMatches: string[]
  zones: ZoneInfo[]
  verdict: Verdict
  notes: string[]
  /** So với nền tảng đối ứng (Android ↔ iOS) */
  other?: { platform: InspectPlatform; verdict: Verdict; differs: boolean }
}

/* ------------------------------ phân tích ------------------------------ */

function mapAndroidErrorCode(n: number): number {
  if (n === 204 || n === 408 || n === 520 || n === 599) return n
  if (n >= 500 && n <= 598) return 500
  return 520
}

/** Android bỏ phần tử không phải object; iOS từ chối cả mảng nếu có phần tử không phải object */
function effectiveArray(raw: unknown, ios: boolean): { items: Obj[] | null; dropped: number; rejectedWhole: boolean } {
  if (!Array.isArray(raw)) return { items: null, dropped: 0, rejectedWhole: false }
  const nonObj = raw.filter(v => !isObj(v)).length
  if (ios && nonObj > 0) return { items: null, dropped: nonObj, rejectedWhole: true }
  return { items: raw.filter(isObj), dropped: nonObj, rejectedWhole: false }
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[])
  for (let j = 1; j <= b.length; j++) dp[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  }
  return dp[a.length][b.length]
}

export function nearBlockIds(target: string, ids: string[]): string[] {
  const t = target.trim().toLowerCase()
  if (!t) return []
  return ids
    .map(id => ({ id, score: id === target ? 99 : id.trim().toLowerCase() === t ? 0 : Math.min(levenshtein(id.toLowerCase(), t), id.toLowerCase().includes(t) || t.includes(id.toLowerCase()) ? 1 : 99) }))
    .filter(x => x.score <= 2)
    .sort((a, b) => a.score - b.score)
    .slice(0, 3)
    .map(x => x.id)
}

/** Block id mà widget sẽ tìm, theo từng nền tảng (C1 §2) */
export function targetBlockId(input: InspectInput): { id: string | null; note: string } {
  const blockId = input.blockId
  const refId = input.refId
  const has = (v: string) => v !== ''
  switch (input.platform) {
    case 'android':
      return has(blockId) ? { id: blockId, note: 'blockId truyền vào' } : has(refId)
        ? { id: refId, note: 'blockId trống: Android lấy ref_id' } : { id: null, note: 'không có blockId lẫn ref_id' }
    case 'kmm-android':
      return has(blockId) ? { id: blockId, note: 'blockId truyền vào' }
        : { id: '', note: 'blockId trống: host KMM Android truyền "" nên không khớp block nào' }
    case 'ios':
      if (has(blockId)) return { id: blockId, note: 'blockId truyền vào' }
      return input.passRefIdKey && has(refId)
        ? { id: refId, note: 'blockId trống: iOS lấy key ref_id mà caller truyền thêm' }
        : { id: IOS_DEFAULT_BLOCK_ID, note: `blockId trống và không có key ref_id: iOS dùng mặc định "${IOS_DEFAULT_BLOCK_ID}"` }
    case 'kmm-ios':
      return has(blockId) ? { id: blockId, note: 'blockId truyền vào' }
        : { id: IOS_DEFAULT_BLOCK_ID, note: `blockId trống: binding KMM iOS bỏ key này nên iOS dùng mặc định "${IOS_DEFAULT_BLOCK_ID}"` }
  }
}

const emptyVerdict = (headline: string, reasons: string[], callback: string, errorCode?: number): Verdict => ({ renders: false, headline, reasons, callback, errorCode })
const noBlockCallback = (ios: boolean) => (ios ? 'onLoaded(nil)' : 'onLoaded(null)')

/** Kiểm tra root node SDUI: theo C1 §5, node lỗi bị bỏ qua và không báo lỗi trên native */
export function checkSduiRoot(root: unknown): SduiReport {
  const errors: string[] = []
  const warnings: string[] = []
  const visit = (node: unknown, path: string) => {
    if (!isObj(node)) { errors.push(`${path}: node phải là object`); return }
    if (typeof node.type !== 'string' || node.type === '') { errors.push(`${path}.type: thiếu type`); return }
    if (!SDUI_TYPES.includes(node.type)) { errors.push(`${path}.type: "${node.type}" không phải component SDUI đã biết (${SDUI_TYPES.join(', ')})`); return }
    if (node.property !== undefined && !isObj(node.property)) errors.push(`${path}.property: phải là object`)
    if (node.value === undefined && node.type !== 'spacer') warnings.push(`${path}.value: thiếu value`)
    const children = isObj(node.value) ? node.value.children : undefined
    if (Array.isArray(children)) children.forEach((c, i) => visit(c, `${path}.value.children[${i}]`))
  }
  visit(root, '$')

  // Validator có sẵn của tool (src/renderers/sdui/validator.ts) cho phần style/property; bỏ lỗi "type không hợp lệ"
  // vì validator chỉ biết 5 component cũ, còn spec 1.1.1 có thêm tag, box, pager, pageIndicator, progressBar.
  if (isObj(root)) {
    const wrapped = { lazy_loads: [{ type: 'server_driven_widget', block_id: 'x', data: [{ type: 'template_widget', templateType: 'SDUI_WIDGET', data: [root] }] }] }
    const result = SDUIValidator.validate(wrapped)
    for (const e of result.errors) {
      if (e.code === 'INVALID_COMPONENT_TYPE') continue
      errors.push(`${e.path.replace(/^\$\.lazy_loads\[0\]\.data\[0\]\.data\[0\]/, '$')}: ${e.message}`)
    }
    for (const w of result.warnings) warnings.push(`${w.path.replace(/^\$\.lazy_loads\[0\]\.data\[0\]\.data\[0\]/, '$')}: ${w.message}`)
  }
  return { ok: errors.length === 0, errors, warnings }
}

const RENDERERS: Record<string, { android: string | null; ios: string | null }> = {
  half_banner: { android: 'HalfBanner', ios: 'HalfBanner' },
  carousel_banner: { android: 'CarouselComponent', ios: 'CarouselComponentSwitcher' },
  carousel_message: { android: 'CarouselMessage', ios: 'CarouselMessage' },
  masthead_banner: { android: 'MastheadBanner', ios: 'MastheadBanner' },
  thin_banner: { android: 'ThinBanner', ios: 'ThinBanner' },
  banner: { android: 'FullBanner', ios: 'ThinBanner (tỉ lệ 351:56)' },
  collection_block: { android: 'CollectionBlockView', ios: 'CollectionBlockView' },
}

function analyseZone(zone: Obj, index: number, ios: boolean): ZoneInfo {
  const type = typeof zone.type === 'string' ? zone.type : null
  const base: ZoneInfo = { index, type, templateType: null, renderer: null, renders: false, note: '' }
  if (!type) return { ...base, note: 'thiếu type: zone bị bỏ qua' }

  if (type === 'server_driven_widget') {
    const data = zone.data
    let root: unknown
    if (isObj(data)) root = data
    else if (Array.isArray(data) && ios && data.length > 0) root = data[0]
    else if (Array.isArray(data)) return { ...base, renderer: 'SDUI', note: 'Android yêu cầu data là object (mảng bị bỏ qua); iOS sẽ lấy phần tử đầu' }
    else return { ...base, renderer: 'SDUI', note: 'data thiếu hoặc không phải object: zone bị bỏ qua' }
    const sdui = checkSduiRoot(root)
    return { ...base, renderer: 'SDUI', renders: sdui.ok, sdui, note: sdui.ok ? 'root SDUI hợp lệ' : 'SDUI không parse được: zone bị bỏ qua, không báo lỗi' }
  }

  if (type === 'template_widget') {
    const templateType = typeof zone.templateType === 'string' ? zone.templateType : null
    const t: ZoneInfo = { ...base, templateType, renderer: templateType ? `template ${templateType}` : null }
    if (!templateType) return { ...t, note: 'thiếu templateType: zone bị bỏ qua' }
    if (!TEMPLATE_TYPES.includes(templateType)) return { ...t, note: `templateType "${templateType}" không hợp lệ (phải đúng chữ HOA): zone bị bỏ qua` }
    const data = zone.data
    if (templateType === 'SDUI_WIDGET') {
      let root: unknown = Array.isArray(data) ? data[0] : data
      let sdui = checkSduiRoot(root)
      if (!sdui.ok && isObj(root) && root.data !== undefined) {
        root = Array.isArray(root.data) ? root.data[0] : root.data
        const retry = checkSduiRoot(root)
        if (retry.ok) sdui = retry
      }
      return { ...t, renderer: 'SDUI (SDUI_WIDGET)', renders: sdui.ok, sdui, note: sdui.ok ? 'root SDUI hợp lệ' : 'SDUI không parse được: zone bị bỏ qua, không báo lỗi' }
    }
    if (data === null || data === undefined) return { ...t, note: 'data thiếu: zone bị bỏ qua' }
    if (ios && !(isObj(data) || (Array.isArray(data) && data.length > 0))) return { ...t, note: 'iOS yêu cầu data là object hoặc mảng không rỗng: zone bị bỏ qua' }
    return { ...t, renders: true, note: 'template hợp lệ (chưa kiểm tra nội dung data)' }
  }

  if (type === 'floating_icon') return { ...base, note: 'floating_icon không phải block renderer: chỉ dùng qua first_loads + showFloatingIcon' }
  if (type === 'qlct_widget' || type === 'promotion_widget') {
    return { ...base, note: ios ? 'iOS nhận diện nhưng không render' : 'Android không biết type này: zone bị bỏ qua' }
  }
  const renderer = RENDERERS[type]
  if (!renderer) return { ...base, note: `type "${type}" không có renderer: zone bị bỏ qua (không lỗi, các zone khác vẫn render)` }
  return { ...base, renderer: ios ? renderer.ios : renderer.android, renders: true, note: 'có renderer (chưa kiểm tra nội dung data)' }
}

function inspectCore(input: InspectInput, data: unknown): Omit<InspectResult, 'parseError' | 'maskedPaths' | 'other'> {
  const ios = isIOSPlatform(input.platform)
  const notes: string[] = []
  const none = (verdict: Verdict, extra: Partial<InspectResult> = {}) => ({
    targetBlockId: null, targetNote: '', blocks: [], nearMatches: [], zones: [], verdict, notes, ...extra,
  })

  if (!isObj(data)) {
    return none(emptyVerdict('Widget trống vì response không phải object', ['Host phải trả một object {"lazy_loads": [...]}.'], noBlockCallback(ios)))
  }

  if (!ios && typeof data.errorCode === 'number') {
    const code = mapAndroidErrorCode(data.errorCode)
    return none(emptyVerdict(`Widget trống vì lỗi ${code} ${ERROR_NAMES[code]}`, [
      `Response có errorCode ${data.errorCode}: Android xử lý trước lazy_loads (${data.errorCode === code ? 'giữ nguyên' : `đổi thành ${code}`}).`,
    ], `onLoaded({errorCode: ${code}, errorMessage})`, code))
  }
  if (ios && data.errorCode !== undefined) notes.push('iOS bỏ qua errorCode ở top level và xử lý response như bình thường (Android sẽ báo lỗi).')

  const missingWrapper = !Array.isArray(data.lazy_loads) && isObj(data.data) && Array.isArray(data.data.lazy_loads)
  if (missingWrapper) notes.push('lazy_loads nằm trong "data": native không bóc lớp này, hãy trả lazy_loads ở top level.')

  /* floating icon */
  if (input.showFloatingIcon) {
    const eff = effectiveArray(data.first_loads, ios)
    const items = eff.items ?? []
    if (eff.rejectedWhole) notes.push('iOS từ chối cả first_loads vì có phần tử không phải object.')
    const zones = items.map((z, i) => ({ ...analyseZone(z, i, ios), note: z.type === 'floating_icon' ? 'zone floating_icon' : 'không phải floating_icon' }))
    const idx = items.findIndex(z => z.type === 'floating_icon')
    const blocks: BlockInfo[] = items.map((z, i) => ({ index: i, blockId: typeof z.id === 'string' ? z.id : null, zoneCount: null, selected: i === idx }))
    if (idx >= 0) {
      return { targetBlockId: null, targetNote: 'showFloatingIcon = true: bỏ qua chọn block, dùng zone floating_icon đầu tiên trong first_loads', blocks, nearMatches: [], zones, notes,
        verdict: { renders: true, headline: 'Widget sẽ hiển thị (floating icon)', reasons: [`first_loads[${idx}] là floating_icon.`], callback: 'onLoaded(...)' } }
    }
    return { targetBlockId: null, targetNote: 'showFloatingIcon = true', blocks, nearMatches: [], zones, notes,
      verdict: emptyVerdict('Widget trống vì không có floating_icon', ['first_loads không có zone type "floating_icon". Không báo lỗi.'], noBlockCallback(ios)) }
  }

  const eff = effectiveArray(data.lazy_loads, ios)
  const raw = Array.isArray(data.lazy_loads) ? data.lazy_loads : []
  if (eff.dropped > 0 && !ios) notes.push(`Android bỏ ${eff.dropped} phần tử lazy_loads không phải object.`)
  if (!eff.items || eff.items.length === 0) {
    const why = data.lazy_loads === undefined ? 'thiếu lazy_loads'
      : !Array.isArray(data.lazy_loads) ? 'lazy_loads không phải mảng'
      : eff.rejectedWhole ? 'iOS từ chối cả mảng vì có phần tử không phải object'
      : 'lazy_loads rỗng'
    return none(emptyVerdict('Widget trống vì lỗi 204 EMPTY', [`${why}.`], 'onLoaded({errorCode: 204, errorMessage})', 204), {
      blocks: raw.map((b, i) => ({ index: i, blockId: isObj(b) && typeof b.block_id === 'string' ? b.block_id : null, zoneCount: null, selected: false })),
    })
  }

  const { id: target, note: targetNote } = targetBlockId(input)
  const blockList = eff.items
  const ids = blockList.map(b => (typeof b.block_id === 'string' ? b.block_id : null))
  const matchIdx = target === null ? -1 : ids.findIndex(id => id === target)
  const blocks: BlockInfo[] = blockList.map((b, i) => ({ index: i, blockId: ids[i], zoneCount: Array.isArray(b.data) ? b.data.length : null, selected: i === matchIdx }))
  const masthead = input.type === 'masthead_banner' && input.defaultImage.trim() !== ''

  if (matchIdx < 0) {
    const near = target ? nearBlockIds(target, ids.filter((x): x is string => x !== null)) : []
    if (masthead) {
      return { targetBlockId: target, targetNote, blocks, nearMatches: near, zones: [], notes,
        verdict: { renders: true, headline: 'Widget sẽ hiển thị (ảnh mặc định masthead)', reasons: [`Không có block_id "${target}", nhưng type = masthead_banner và có defaultImage nên native tạo block giả và hiện ảnh mặc định.`], callback: 'onLoaded(...)' } }
    }
    return { targetBlockId: target, targetNote, blocks, nearMatches: near, zones: [], notes,
      verdict: emptyVerdict(`Widget trống vì không có block_id = "${target ?? ''}"`, [
        'So khớp là bằng nhau tuyệt đối, phân biệt hoa thường, không trim; block đầu tiên khớp được chọn.',
        'Không báo lỗi: widget rỗng, không có chiều cao.',
      ], noBlockCallback(ios)) }
  }

  const block = blockList[matchIdx]
  const duplicates = ids.filter(id => id === target).length
  if (duplicates > 1) notes.push(`Có ${duplicates} block cùng block_id "${target}": chỉ block đầu tiên được dùng.`)

  if (!Array.isArray(block.data) || block.data.length === 0) {
    if (masthead) {
      return { targetBlockId: target, targetNote, blocks, nearMatches: [], zones: [], notes,
        verdict: { renders: true, headline: 'Widget sẽ hiển thị (ảnh mặc định masthead)', reasons: ['Block khớp nhưng data rỗng; masthead_banner có defaultImage nên không coi là lỗi.'], callback: 'onLoaded(...)' } }
    }
    return { targetBlockId: target, targetNote, blocks, nearMatches: [], zones: [], notes,
      verdict: emptyVerdict('Widget trống vì block khớp nhưng không có zone', [
        `block "${target}" có data ${Array.isArray(block.data) ? 'rỗng' : 'thiếu hoặc không phải mảng'}.`,
        'onLoaded vẫn được gọi với block này; chiều cao 0.',
      ], 'onLoaded(block)') }
  }

  const zones = block.data.map((z, i) => (isObj(z) ? analyseZone(z, i, ios) : { index: i, type: null, templateType: null, renderer: null, renders: false, note: 'zone không phải object: bị bỏ qua' } as ZoneInfo))
  const rendered = zones.filter(z => z.renders)
  if (rendered.length > 0) {
    return { targetBlockId: target, targetNote, blocks, nearMatches: [], zones, notes,
      verdict: { renders: true, headline: 'Widget sẽ hiển thị', reasons: [`${rendered.length}/${zones.length} zone có renderer.`], callback: 'onLoaded(block)' } }
  }
  return { targetBlockId: target, targetNote, blocks, nearMatches: [], zones, notes,
    verdict: emptyVerdict('Widget trống vì không zone nào render được', zones.map(z => `zone[${z.index}] ${z.type ?? '(không có type)'}: ${z.note}`), 'onLoaded(block)') }
}

/**
 * Response của CNS layout API có dạng {success, message, data: {first_loads, lazy_loads, ml_model}} và host chỉ
 * truyền `data` cho native-widget. Chấp nhận cả dạng bọc lẫn dạng trần (đã là `data`).
 */
export function unwrapLayout(value: unknown): { value: unknown; unwrapped: boolean } {
  if (isObj(value) && !('lazy_loads' in value) && !('first_loads' in value) && isObj(value.data)
    && ('lazy_loads' in value.data || 'first_loads' in value.data)) {
    return { value: value.data, unwrapped: true }
  }
  return { value, unwrapped: false }
}

const COUNTERPART: Record<InspectPlatform, InspectPlatform> = { android: 'ios', ios: 'android', 'kmm-android': 'kmm-ios', 'kmm-ios': 'kmm-android' }

export function inspect(input: InspectInput): InspectResult {
  const empty = (parseError: string): InspectResult => ({
    parseError, maskedPaths: [], targetBlockId: null, targetNote: '', blocks: [], nearMatches: [], zones: [], notes: [],
    verdict: emptyVerdict('Chưa phân tích được', [parseError], ''),
  })
  if (input.text.trim() === '') return empty('Dán response JSON vào editor.')
  let data: unknown
  try {
    data = JSON.parse(input.text)
  } catch (err) {
    return empty(`JSON không hợp lệ: ${(err as Error).message}`)
  }
  const maskedPaths = maskSensitive(data).paths
  if (isObj(data) && data.success === false) {
    const message = typeof data.message === 'string' ? data.message : 'không có message'
    return {
      maskedPaths, targetBlockId: null, targetNote: '', blocks: [], nearMatches: [], zones: [], notes: [],
      verdict: emptyVerdict('Widget trống vì API trả success = false', [`message: ${message}`, 'Host không có dữ liệu hợp lệ để đưa cho native-widget.'], 'host gọi callback(null) → errorCode 520'),
    }
  }
  const { value: layout, unwrapped } = unwrapLayout(data)
  const addNote = <T extends { notes: string[] }>(r: T): T => (unwrapped ? { ...r, notes: ['Đã bóc lớp "data" của response API: host chỉ truyền phần này cho native-widget.', ...r.notes] } : r)
  const result = addNote(inspectCore(input, layout))
  const otherPlatform = COUNTERPART[input.platform]
  const other = inspectCore({ ...input, platform: otherPlatform }, layout)
  const differs = other.verdict.renders !== result.verdict.renders || other.verdict.errorCode !== result.verdict.errorCode || other.targetBlockId !== result.targetBlockId
  return { ...result, maskedPaths, other: { platform: otherPlatform, verdict: other.verdict, differs } }
}
