/**
 * Sinh code tích hợp CNS cho RN, Android Compose, iOS SwiftUI và KMM từ một form.
 * Nguồn sự thật: docs/INTEGRATION.md (mini app) và docs/integration/native-kmm.md (native/KMM).
 */

export const TEMPLATE_WIDGET_TYPES = [
  'FLOATING_ICON', 'THIN_BANNER', 'HALF_BANNER', 'ACTIVATION_WIDGET', 'IMAGE_WIDGET', 'RATING_WIDGET',
  'MASTHEAD_BANNER', 'DYNAMIC_WIDGET', 'CAROUSEL_BANNER', 'POPUP', 'ENGAGE_WIDGET', 'PROGRESS_WIDGET',
] as const
export type TemplateWidgetTypeKey = typeof TEMPLATE_WIDGET_TYPES[number]

/** Giá trị chuỗi của TemplateWidgetType là tên viết thường */
export const typeValue = (key: TemplateWidgetTypeKey) => key.toLowerCase()

export const STYLE_EDGE_KEYS = [
  'marginTop', 'marginBottom', 'marginLeft', 'marginRight', 'marginHorizontal', 'marginVertical',
  'paddingTop', 'paddingBottom', 'paddingLeft', 'paddingRight', 'paddingHorizontal', 'paddingVertical',
] as const
export type StyleKey = typeof STYLE_EDGE_KEYS[number]

export interface SnippetInput {
  refId: string
  blockId: string
  serviceId: string
  type: '' | TemplateWidgetTypeKey
  defaultImage: string
  isShowSkeleton: boolean
  showFloatingIcon: boolean
  isReload: boolean
  heightInt?: number
  nativeUIConfig: { cornerRadius?: number; widgetUIBackground: string; spacing?: number }
  styleContainer: Partial<Record<StyleKey, number>>
  /** Native: padding mặc định 12 mỗi cạnh khi true */
  fromMiniApp: boolean
  /** Native iOS */
  fromTabMe: boolean
  itemSpacing?: number
  useMockData: boolean
  /** KMM CornerStoneExtra */
  extParamsJson: string
  shouldKeepCacheForSession: boolean
  backgroundColor: string
}

export const emptyInput = (): SnippetInput => ({
  refId: '', blockId: '', serviceId: '', type: '', defaultImage: '',
  isShowSkeleton: false, showFloatingIcon: false, isReload: false,
  nativeUIConfig: { widgetUIBackground: '' }, styleContainer: {},
  fromMiniApp: false, fromTabMe: false, useMockData: false,
  extParamsJson: '', shouldKeepCacheForSession: false, backgroundColor: '',
})

export type Platform = 'rn' | 'android' | 'ios' | 'kmm'

export interface Warning {
  level: 'error' | 'warn' | 'info'
  platforms: Platform[]
  text: string
}

const ALL: Platform[] = ['rn', 'android', 'ios', 'kmm']

const nonEmpty = (value: string) => value.trim() !== ''
const quote = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\$/g, '\\$')}"`
const jsQuote = (value: string) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`
const swiftQuote = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`

const num = (value: number) => String(value)
const isNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** `#RRGGBB` / `#AARRGGBB` → 0xAARRGGBB cho Compose Color */
export function composeColor(hex: string): string | null {
  const match = /^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(hex.trim())
  if (!match) return null
  const digits = match[1].length === 6 ? `FF${match[1]}` : match[1]
  return `Color(0x${digits.toUpperCase()})`
}

export interface ParsedExt {
  ok: boolean
  value: Record<string, string | number | boolean | null>
  error?: string
}

export function parseExtParams(json: string): ParsedExt {
  if (!nonEmpty(json)) return { ok: true, value: {} }
  try {
    const parsed = JSON.parse(json)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, value: {}, error: 'extParams phải là một object JSON' }
    for (const v of Object.values(parsed)) {
      if (v !== null && !['string', 'number', 'boolean'].includes(typeof v)) {
        return { ok: false, value: {}, error: 'extParams chỉ hỗ trợ giá trị string, number, boolean hoặc null' }
      }
    }
    return { ok: true, value: parsed }
  } catch {
    return { ok: false, value: {}, error: 'extParams không phải JSON hợp lệ' }
  }
}

/** Cạnh nào đã được styleContainer khai báo (margin + padding cộng lại), theo cách JS của cornerstone-native gom */
export function styleEdges(style: SnippetInput['styleContainer']) {
  const get = (k: StyleKey) => style[k]
  const edge = (side: 'Top' | 'Bottom' | 'Left' | 'Right') => {
    const axis = side === 'Top' || side === 'Bottom' ? 'Vertical' : 'Horizontal'
    const keys = [`margin${side}`, `margin${axis}`, `padding${side}`, `padding${axis}`] as StyleKey[]
    const defined = keys.filter(k => isNum(get(k)))
    return { defined: defined.length > 0, sum: defined.reduce((acc, k) => acc + (get(k) as number), 0) }
  }
  return { top: edge('Top'), bottom: edge('Bottom'), left: edge('Left'), right: edge('Right') }
}

const hasStyle = (style: SnippetInput['styleContainer']) => STYLE_EDGE_KEYS.some(k => isNum(style[k]))

export function getWarnings(input: SnippetInput): Warning[] {
  const out: Warning[] = []
  const ext = parseExtParams(input.extParamsJson)

  if (!nonEmpty(input.refId)) {
    out.push({ level: 'error', platforms: ALL, text: 'Thiếu refId: widget không lấy được dữ liệu.' })
  }
  if (!nonEmpty(input.blockId) && !input.showFloatingIcon) {
    out.push({ level: 'warn', platforms: ['rn'], text: 'blockId đang trống: nên truyền blockId. Trên iOS, blockId trống hoặc không khớp chắc chắn kết thúc bằng onViewFailed với status empty_data (JS tra nativeEvent[blockId]); trên Android thường là vậy (việc lọc diễn ra ở native).' })
    out.push({ level: 'warn', platforms: ['android'], text: 'blockId đang trống: Android lấy blockId = ref_id. Không truyền chuỗi rỗng ("" không khớp block nào); nếu không có thì bỏ hẳn key.' })
    out.push({ level: 'warn', platforms: ['ios'], text: 'blockId đang trống: iOS chỉ lấy ref_id làm blockId nếu bạn truyền thêm key ref_id; nếu không sẽ dùng "HomeScreen_HomeNative_block_0" (gần như không khớp). Nên truyền blockId.' })
    out.push({ level: 'warn', platforms: ['kmm'], text: 'blockId đang trống: KMM Android truyền "" xuống native nên không khớp block nào và widget rỗng. iOS bỏ blockId rỗng nên rơi về mặc định. Luôn truyền blockId.' })
  }
  out.push({ level: 'info', platforms: ['rn'], text: 'Dưới build 50600 (Android) hoặc 50103 (iOS), component rơi về V4 (@momo-platform/widget): cần cài package đó cùng index và featureCode/tag; index undefined thì không render gì. Snippet này theo V5.' })
  out.push({ level: 'info', platforms: ['rn'], text: 'Không đọc được build number thì component không render gì. Chỉ lần onLoaded đầu tiên được xử lý (bật isReload để tải lại khi focus).' })
  if (input.showFloatingIcon) {
    out.push({ level: 'info', platforms: ['rn'], text: 'showFloatingIcon = true: chỉ FloatingIcon render và nó chỉ nhận params, nên snippet bỏ styleContainer, heightInt, isShowSkeleton và blockId, đồng thời đặt type FLOATING_ICON.' })
  }
  if (input.showFloatingIcon && nonEmpty(input.blockId)) {
    out.push({ level: 'info', platforms: ALL, text: 'showFloatingIcon = true: chỉ render floating icon, block nội dung (blockId) không render.' })
  }
  if (hasStyle(input.styleContainer)) {
    const e = styleEdges(input.styleContainer)
    const missing = (['top', 'bottom', 'left', 'right'] as const).filter(side => !e[side].defined)
    out.push({
      level: 'warn', platforms: ['rn'],
      text: missing.length
        ? `Bẫy styleContainer: từ app build ≥ 50900, margin/padding trong styleContainer thay thế mặc định 12 của native và cạnh không khai báo thành 0. Cạnh đang thành 0: ${missing.join(', ')}.`
        : 'styleContainer khai báo đủ bốn cạnh: từ build ≥ 50900 giá trị này (margin + padding cộng lại) thay mặc định 12. Dưới 50900, nó là margin RN cộng thêm lên padding 12 của native.',
    })
  }
  if (input.type === 'MASTHEAD_BANNER' && !nonEmpty(input.defaultImage)) {
    out.push({ level: 'info', platforms: ALL, text: 'Masthead: nên có defaultImage để vẫn hiện ảnh khi dữ liệu rỗng. Nếu banner nằm dưới header JS trong suốt, dùng MastheadHeaderBanner (RN).' })
  }
  if (input.type === 'FLOATING_ICON' && !input.showFloatingIcon) {
    out.push({ level: 'info', platforms: ALL, text: 'type FLOATING_ICON: thường kết hợp showFloatingIcon = true để lấy floating icon.' })
  }
  if (!ext.ok) out.push({ level: 'error', platforms: ['kmm'], text: ext.error ?? 'extParams không hợp lệ.' })
  if (input.nativeUIConfig.widgetUIBackground && !/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(input.nativeUIConfig.widgetUIBackground.trim())) {
    out.push({ level: 'warn', platforms: ALL, text: 'widgetUIBackground nên là mã hex, ví dụ #FFFF00.' })
  }
  if (nonEmpty(input.backgroundColor) && !composeColor(input.backgroundColor)) {
    out.push({ level: 'warn', platforms: ['kmm'], text: 'backgroundColor KMM nên là mã hex (#RRGGBB hoặc #AARRGGBB); giá trị này bị bỏ qua.' })
  }
  out.push({
    level: 'info', platforms: ['kmm'],
    text: nonEmpty(input.blockId)
      ? 'KMM: đổi blockId mà giữ nguyên refId thì widget không tự dựng lại. Code sinh ra đã bọc trong key(blockId) { ... }.'
      : 'KMM: nếu về sau đổi blockId động (giữ nguyên refId), bọc widget trong key(blockId) { ... } để buộc dựng lại.',
  })
  out.push({
    level: 'info', platforms: ['kmm'],
    text: 'KMM: iOS không gọi onUpdateData khi không có block. Nếu bạn chờ dữ liệu để hiện UI, đặt timeout (ví dụ 5 giây) hoặc theo dõi onLayoutChanged.',
  })
  const iosNumbers = isNum(input.itemSpacing) || isNum(input.nativeUIConfig.cornerRadius) || isNum(input.nativeUIConfig.spacing)
  if (iosNumbers) {
    out.push({ level: 'info', platforms: ['ios'], text: 'iOS: itemSpacing, nativeUIConfig.cornerRadius và nativeUIConfig.spacing phải là CGFloat (hoặc NSNumber). Int và Double bị bỏ qua mà không báo lỗi, nên snippet đã bọc CGFloat(...). Khi sửa tay, giữ nguyên dạng này.' })
  }
  const kmmIgnored = [
    input.isShowSkeleton && 'isShowSkeleton', input.showFloatingIcon && 'showFloatingIcon', input.fromMiniApp && 'fromMiniApp',
    input.type && 'type', nonEmpty(input.defaultImage) && 'defaultImage',
    (isNum(input.nativeUIConfig.cornerRadius) || isNum(input.nativeUIConfig.spacing) || nonEmpty(input.nativeUIConfig.widgetUIBackground)) && 'nativeUIConfig',
  ].filter(Boolean) as string[]
  if (kmmIgnored.length) {
    out.push({ level: 'warn', platforms: ['kmm'], text: `KMM (CornerStoneExtra) không truyền được: ${kmmIgnored.join(', ')}. Host không forward các tham số này nên chúng bị bỏ qua. Padding đặt qua onModifier(PaddingRequested).` })
  }
  if (isNum(input.itemSpacing)) out.push({ level: 'info', platforms: ['android'], text: 'itemSpacing không có tác dụng trên Android native; dùng nativeUIConfig.spacing.' })
  if (input.fromTabMe || input.useMockData) {
    out.push({ level: 'info', platforms: ['android'], text: `${[input.fromTabMe && 'fromTabMe', input.useMockData && 'useMockData'].filter(Boolean).join(', ')} chỉ có tác dụng trên iOS; snippet Android không có.` })
  }
  if (input.shouldKeepCacheForSession) out.push({ level: 'info', platforms: ['kmm'], text: 'shouldKeepCacheForSession chỉ có tác dụng trên iOS.' })
  if (input.useMockData) {
    out.push({ level: 'error', platforms: ['ios', 'kmm'], text: 'useMockData = true: iOS hiện dữ liệu mẫu đóng gói sẵn và bỏ qua response thật. CHỈ DÙNG KHI TEST, tắt trước khi release.' })
  }
  if (nonEmpty(input.extParamsJson) && ext.ok) {
    out.push({ level: 'info', platforms: ['android', 'ios'], text: 'extParams được truyền dạng chuỗi JSON dưới key "extParams" và chuyển nguyên cho handler onRequestCornerStone của host.' })
    out.push({ level: 'info', platforms: ['rn'], text: 'extParams không có trong CornerStoneWidget: chỉ dùng cho native và KMM.' })
  }
  out.push({
    level: 'info', platforms: ['android', 'ios'],
    text: 'Native không có dữ liệu nếu host chưa đăng ký onRequestCornerStone (CornerstoneStore.setHandlers, một lần, trước khi widget xuất hiện): widget báo errorCode 520. KMM và mini app: host MoMo đã đăng ký sẵn.',
  })
  if (input.fromMiniApp) {
    out.push({ level: 'info', platforms: ['android', 'ios'], text: 'fromMiniApp = true: native áp padding mặc định 12 mỗi cạnh (trừ masthead và thin banner nhiều item). Native thuần thường để false (không padding).' })
  }
  return out
}

/* ------------------------------ RN ------------------------------ */

export function generateRN(input: SnippetInput): string {
  // showFloatingIcon: chỉ floating icon render; styleContainer, heightInt, isShowSkeleton không có tác dụng và blockId không cần
  const floating = input.showFloatingIcon
  const type = floating ? 'FLOATING_ICON' : input.type
  const params: string[] = []
  const add = (line: string) => params.push(`    ${line},`)
  if (nonEmpty(input.refId)) add(`refId: ${jsQuote(input.refId)}`)
  if (!floating && nonEmpty(input.blockId)) add(`blockId: ${jsQuote(input.blockId)}`)
  if (nonEmpty(input.serviceId)) add(`serviceId: ${jsQuote(input.serviceId)}`)
  if (type) add(`type: TemplateWidgetType.${type}`)
  if (!floating && isNum(input.heightInt)) add(`heightInt: ${num(input.heightInt)}`)
  if (!floating && input.isShowSkeleton) add('isShowSkeleton: true')
  if (floating) add('showFloatingIcon: true')
  if (input.isReload) add('isReload: true')
  if (nonEmpty(input.defaultImage)) add(`defaultImage: ${jsQuote(input.defaultImage)}`)

  const ui: string[] = []
  if (isNum(input.nativeUIConfig.cornerRadius)) ui.push(`cornerRadius: ${num(input.nativeUIConfig.cornerRadius)}`)
  if (nonEmpty(input.nativeUIConfig.widgetUIBackground)) ui.push(`widgetUIBackground: ${jsQuote(input.nativeUIConfig.widgetUIBackground.trim())}`)
  if (isNum(input.nativeUIConfig.spacing)) ui.push(`spacing: ${num(input.nativeUIConfig.spacing)}`)
  if (ui.length) params.push(`    nativeUIConfig: {\n${ui.map(l => `      ${l},`).join('\n')}\n    },`)

  const style = floating ? [] : STYLE_EDGE_KEYS.filter(k => isNum(input.styleContainer[k])).map(k => `    ${k}: ${num(input.styleContainer[k] as number)},`)

  const callbacks = [
    "  onViewSuccess={res => console.log('CNS loaded', res?.blockId, res?.requestId)}",
    "  onViewFailed={err => console.log('CNS failed', err?.status, err?.message)}",
  ]
  const imports = type ? "import { CornerStoneWidget, TemplateWidgetType } from '@momo-platform/cornerstone-native';" : "import { CornerStoneWidget } from '@momo-platform/cornerstone-native';"
  const lines = [
    '// package.json: "@momo-platform/cornerstone-native": "cns"  (cài theo dist-tag cns, không dùng latest)',
    imports,
    '',
    '<CornerStoneWidget',
    '  params={{',
    ...params,
    '  }}',
  ]
  if (style.length) lines.push('  styleContainer={{', ...style, '  }}')
  lines.push(...callbacks, '/>')

  if (type === 'MASTHEAD_BANNER') {
    const mastheadImports = "import { MastheadHeaderBanner, TemplateWidgetType } from '@momo-platform/cornerstone-native';"
    lines.push(
      '',
      '// Hoặc, khi banner nằm dưới header JS trong suốt (native view chặn chạm vào header):',
      mastheadImports,
      '',
      '<MastheadHeaderBanner',
      '  headerHeight={headerHeight} // vd. useHeaderHeight() của @react-navigation/elements',
      '  params={{',
      ...params,
      '  }}',
      ...(style.length ? ['  styleContainer={{', ...style, '  }}'] : []),
      ...callbacks,
      '/>',
    )
  }
  return lines.join('\n')
}

/* --------------------------- Native maps --------------------------- */

type Entry = [key: string, value: string]

export const MOCK_NOTE = 'CHỈ DÙNG KHI TEST — tắt trước khi release'

/** iOS đọc các số này bằng `as? CGFloat`: Int/Double trong Any bị bỏ qua, nên phải bọc CGFloat */
const cg = (value: number) => `CGFloat(${num(value)})`

function nativeEntries(input: SnippetInput, platform: 'android' | 'ios'): Entry[] {
  const q = platform === 'android' ? quote : swiftQuote
  const e: Entry[] = []
  const str = (k: string, v: string) => nonEmpty(v) && e.push([k, q(v)])
  str(platform === 'android' ? 'ref_id' : 'refId', input.refId)
  str('blockId', input.blockId)
  str('service_id', input.serviceId)
  if (input.type) e.push(['type', q(typeValue(input.type))])
  str('defaultImage', input.defaultImage)
  if (input.isShowSkeleton) e.push(['isShowSkeleton', 'true'])
  if (input.showFloatingIcon) e.push(['showFloatingIcon', 'true'])
  if (input.fromMiniApp) e.push(['fromMiniApp', 'true'])
  if (platform === 'ios') {
    if (isNum(input.itemSpacing)) e.push(['itemSpacing', cg(input.itemSpacing)])
    if (input.fromTabMe) e.push(['fromTabMe', 'true'])
    if (input.useMockData) e.push(['useMockData', `true, // ${MOCK_NOTE}`])
  }
  return e
}

function nativeUI(input: SnippetInput, platform: 'android' | 'ios'): string[] {
  const q = platform === 'android' ? quote : swiftQuote
  const ui: Entry[] = []
  const n = (value: number) => (platform === 'ios' ? cg(value) : num(value))
  if (isNum(input.nativeUIConfig.cornerRadius)) ui.push(['cornerRadius', n(input.nativeUIConfig.cornerRadius)])
  if (nonEmpty(input.nativeUIConfig.widgetUIBackground)) ui.push(['widgetUIBackground', q(input.nativeUIConfig.widgetUIBackground.trim())])
  if (isNum(input.nativeUIConfig.spacing)) ui.push(['spacing', n(input.nativeUIConfig.spacing)])
  return ui.map(([k, v]) => platform === 'android' ? `${quote(k)} to ${v}` : `${swiftQuote(k)}: ${v}`)
}

export function generateAndroid(input: SnippetInput): string {
  const entries = nativeEntries(input, 'android').map(([k, v]) => `        ${quote(k)} to ${v},`)
  const ext = parseExtParams(input.extParamsJson)
  if (ext.ok && Object.keys(ext.value).length) entries.push(`        "extParams" to ${quote(JSON.stringify(ext.value))},`)
  const ui = nativeUI(input, 'android')
  if (ui.length) entries.push(`        "nativeUIConfig" to mapOf(\n${ui.map(l => `            ${l},`).join('\n')}\n        ),`)
  return [
    'import androidx.compose.ui.Modifier',
    'import androidx.compose.foundation.layout.fillMaxWidth',
    'import com.momoplatform.nativewidget.CornerStoneModule',
    '',
    '// Host đăng ký CornerstoneStore.setHandlers(onRequestCornerStone = ...) một lần, trước khi widget xuất hiện',
    'CornerStoneModule(',
    '    modifier = Modifier.fillMaxWidth(),',
    '    params = mapOf(',
    ...entries,
    '    ),',
    '    onLoaded = { result: Map<String, Any>? ->',
    '        // null = không có block phù hợp; có "errorCode" = lỗi; còn lại = block đã chọn',
    '    },',
    '    onHeightChange = { heightDp: Int ->',
    '        // tuỳ chọn: 0 = rỗng hoặc lỗi',
    '    },',
    ')',
  ].join('\n')
}

export function generateIOS(input: SnippetInput): string {
  const entries = nativeEntries(input, 'ios').map(([k, v]) => (v.includes('//') ? `        ${swiftQuote(k)}: ${v}` : `        ${swiftQuote(k)}: ${v},`))
  const ext = parseExtParams(input.extParamsJson)
  if (ext.ok && Object.keys(ext.value).length) entries.push(`        "extParams": ${swiftQuote(JSON.stringify(ext.value))},`)
  const ui = nativeUI(input, 'ios')
  if (ui.length) entries.push(`        "nativeUIConfig": [\n${ui.map(l => `            ${l},`).join('\n')}\n        ],`)
  return [
    'import SwiftUI',
    'import NativeWidget',
    '',
    '// Host đăng ký CornerstoneStore.shared.setHandlers(onRequestCornerStone: ...) một lần, trước khi widget xuất hiện',
    'CornerStoneModule(',
    '    params: [',
    ...entries,
    '    ],',
    '    onLoaded: { data in',
    '        // nil = không có block; có "errorCode" = lỗi; còn lại = {blockId: blockData}',
    '    },',
    '    onHeightChange: { data in',
    '        let height = data?["height"] as? CGFloat ?? 0   // tuỳ chọn',
    '    }',
    ')',
  ].join('\n')
}

/* ------------------------------ KMM ------------------------------ */

function kotlinAny(value: string | number | boolean | null): string {
  return value === null ? 'null' : typeof value === 'string' ? quote(value) : String(value)
}

export function generateKMM(input: SnippetInput): string {
  const fields: string[] = []
  if (nonEmpty(input.refId)) fields.push(`refId = ${quote(input.refId)}`)
  if (nonEmpty(input.blockId)) fields.push(`blockId = ${quote(input.blockId)}`)
  if (nonEmpty(input.serviceId)) fields.push(`serviceId = ${quote(input.serviceId)}`)
  const ext = parseExtParams(input.extParamsJson)
  const extEntries = Object.entries(ext.value)
  if (ext.ok && extEntries.length) {
    fields.push(`extParams = mapOf(${extEntries.map(([k, v]) => `${quote(k)} to ${kotlinAny(v)}`).join(', ')})`)
  }
  if (isNum(input.itemSpacing)) fields.push(`itemSpacing = ${num(input.itemSpacing)}`)
  if (input.useMockData) fields.push(`useMockData = true, // ${MOCK_NOTE}`)
  if (input.shouldKeepCacheForSession) fields.push('shouldKeepCacheForSession = true')

  const bg = composeColor(input.backgroundColor)
  const callArgs = ['        params = CornerStoneParams(extra = extra),', '        cornerStoneViewDelegate = delegate,']
  if (bg) callArgs.push(`        backgroundColor = ${bg},`)

  const call = [
    '    CornerStoneProviders.providerCornerStoneView(',
    ...callArgs,
    '    )',
  ]
  const wrapped = nonEmpty(input.blockId)
    ? ['    key(' + 'blockId' + ') {', ...call.map(l => `    ${l}`), '    }']
    : call

  const imports = [
    ...(bg ? ['import androidx.compose.ui.graphics.Color'] : []),
    'import androidx.compose.runtime.Composable',
    'import androidx.compose.runtime.remember',
    ...(nonEmpty(input.blockId) ? ['import androidx.compose.runtime.key'] : []),
    'import vn.momo.compose.cornerstone.CornerStoneProviders',
    'import vn.momo.compose.cornerstone.delegate.CornerStoneViewDelegate',
    'import vn.momo.compose.cornerstone.model.CornerStoneExtra',
    'import vn.momo.compose.cornerstone.model.CornerStoneModel',
    'import vn.momo.compose.cornerstone.model.CornerStoneParams',
  ]
  const signature = nonEmpty(input.blockId) ? '@Composable\nfun MyCnsBlock(blockId: String = ' + quote(input.blockId) + ') {' : '@Composable\nfun MyCnsBlock() {'
  const extraKey = nonEmpty(input.blockId) ? 'remember(blockId) {' : 'remember {'
  const extraFields = nonEmpty(input.blockId)
    ? fields.map(f => (f.startsWith('blockId =') ? 'blockId = blockId' : f))
    : fields

  return [
    ...imports,
    '',
    signature,
    `    val extra = ${extraKey}`,
    '        CornerStoneExtra(',
    ...extraFields.map(f => (f.includes('//') ? `            ${f}` : `            ${f},`)),
    '        )',
    '    }',
    '    val delegate = remember {',
    '        object : CornerStoneViewDelegate {',
    '            override fun onUpdateData(data: CornerStoneModel) { /* widget có kết quả */ }',
    '        }',
    '    }',
    '',
    ...wrapped,
    '}',
  ].join('\n')
}

export interface Snippets {
  rn: string
  android: string
  ios: string
  kmm: string
}

export function generateSnippets(input: SnippetInput): Snippets {
  return { rn: generateRN(input), android: generateAndroid(input), ios: generateIOS(input), kmm: generateKMM(input) }
}

/** Ví dụ điền sẵn lấy từ docs */
export const exampleInput = (): SnippetInput => ({
  ...emptyInput(),
  refId: 'AllServiceScreen',
  blockId: 'AllServiceScreen_Default_block_1',
  serviceId: 'Default',
})

