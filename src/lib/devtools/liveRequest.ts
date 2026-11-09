/** Form gọi CNS layout API: dựng request, đọc curl, và danh sách trường được phép nhớ trong localStorage. */

export type LiveEnv = 'staging' | 'dev'

export interface LiveForm {
  env: LiveEnv
  userID: string
  agent_id: string
  ref_id: string
  service_id: string
  devicePerformance: 'high-end' | 'low-end'
  device_os: 'IOS' | 'ANDROID'
  app_code: string
  app_version: string
  lang: string
  session: string
  /** phân tách bằng dấu phẩy, ví dụ popup */
  skipFirstLoadTypes: string
}

export const emptyLiveForm = (): LiveForm => ({
  env: 'staging', userID: '', agent_id: '', ref_id: '', service_id: '', devicePerformance: 'high-end', device_os: 'ANDROID',
  app_code: '', app_version: '', lang: 'vi', session: '', skipFirstLoadTypes: '',
})

/**
 * Các trường được nhớ trong localStorage để khỏi gõ lại tài khoản test (kể cả session, userID, agent_id).
 * ref_id và service_id KHÔNG được nhớ: chúng đổi theo từng lần test và bắt đầu rỗng sau khi tải lại trang.
 * Việc lưu trong form không được làm lộ giá trị ở nơi khác: editor, Inspector và snapshot vẫn che chúng.
 */
export const PERSISTED_KEYS = ['env', 'userID', 'agent_id', 'session', 'devicePerformance', 'device_os', 'app_code', 'app_version', 'lang', 'skipFirstLoadTypes'] as const

export function pickPersistable(form: LiveForm): Partial<LiveForm> {
  const out: Partial<LiveForm> = {}
  for (const key of PERSISTED_KEYS) (out as Record<string, unknown>)[key] = form[key]
  return out
}

const isOneOf = <T extends string>(value: unknown, options: readonly T[]): value is T => typeof value === 'string' && (options as readonly string[]).includes(value)

/** Đọc lại từ storage: chỉ nhận khóa được phép và giá trị đúng kiểu */
export function restoreForm(raw: unknown): LiveForm {
  const form = emptyLiveForm()
  if (typeof raw !== 'object' || raw === null) return form
  const r = raw as Record<string, unknown>
  if (isOneOf(r.env, ['staging', 'dev'] as const)) form.env = r.env
  if (isOneOf(r.devicePerformance, ['high-end', 'low-end'] as const)) form.devicePerformance = r.devicePerformance
  if (isOneOf(r.device_os, ['IOS', 'ANDROID'] as const)) form.device_os = r.device_os
  for (const key of ['userID', 'agent_id', 'session', 'app_code', 'app_version', 'lang', 'skipFirstLoadTypes'] as const) {
    if (typeof r[key] === 'string') form[key] = r[key] as string
  }
  return form
}

/** "Xoá dữ liệu đã lưu": đưa các trường được nhớ về mặc định, giữ ref_id và service_id đang nhập */
export function clearSavedFields(form: LiveForm): LiveForm {
  return { ...emptyLiveForm(), ref_id: form.ref_id, service_id: form.service_id }
}

export interface BuiltRequest {
  headers: Record<string, string>
  body: string
  errors: string[]
}

/** Giá trị người dùng gõ vào ô: bỏ khoảng trắng; đúng một cặp nháy ("" hoặc '') nghĩa là chuỗi rỗng */
export function normalizeInput(value: string): string {
  const trimmed = value.trim()
  return trimmed === '""' || trimmed === "''" ? '' : trimmed
}

/**
 * Dựng request gửi tới /cns-layout. Trường text trống bị bỏ khỏi body, TRỪ service_id:
 * API cần có key service_id (giá trị rỗng vẫn được), thiếu key thì trả 0 block.
 */
export function buildRequest(form: LiveForm): BuiltRequest {
  const errors: string[] = []
  const body: Record<string, unknown> = {}
  const text = (key: keyof LiveForm, name: string = key) => { const v = normalizeInput(form[key]); if (v !== '') body[name] = v }

  if (normalizeInput(form.ref_id) === '') errors.push('Thiếu ref_id.')
  text('userID')
  const agent = normalizeInput(form.agent_id)
  if (agent !== '') {
    const n = Number(agent)
    if (Number.isFinite(n)) body.agent_id = n
    else errors.push('agent_id phải là số.')
  }
  text('ref_id')
  body.service_id = normalizeInput(form.service_id)
  body.devicePerformance = form.devicePerformance
  body.device_os = form.device_os
  text('app_code')
  const version = normalizeInput(form.app_version)
  if (!/^\d{1,9}$/.test(version)) errors.push('app_version phải là số nguyên (ví dụ 50401).')
  else body.app_version = Number(version)
  text('lang')
  text('session')
  const skip = normalizeInput(form.skipFirstLoadTypes).split(',').map(s => s.trim()).filter(Boolean)
  if (skip.length) body.skipFirstLoadTypes = skip

  return {
    headers: { 'Content-Type': 'application/json', app_version: version, env: form.env },
    body: JSON.stringify(body),
    errors,
  }
}

/* --------------------------------- curl --------------------------------- */

/** Tách chuỗi lệnh kiểu shell: nháy đơn/kép, $'..', dấu \\ xuống dòng */
export function shellSplit(input: string): string[] {
  const tokens: string[] = []
  let current = ''
  let started = false
  let i = 0
  const text = input.replace(/\\\r?\n/g, ' ')
  const push = () => { if (started) { tokens.push(current); current = ''; started = false } }
  while (i < text.length) {
    const c = text[i]
    if (/\s/.test(c)) { push(); i++; continue }
    started = true
    if (c === "'") {
      const end = text.indexOf("'", i + 1)
      current += text.slice(i + 1, end === -1 ? undefined : end)
      i = end === -1 ? text.length : end + 1
    } else if (c === '$' && text[i + 1] === "'") {
      i += 2
      while (i < text.length && text[i] !== "'") {
        if (text[i] === '\\' && i + 1 < text.length) { current += text[i + 1] === 'n' ? '\n' : text[i + 1] === 't' ? '\t' : text[i + 1]; i += 2 } else current += text[i++]
      }
      i++
    } else if (c === '"') {
      i++
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < text.length && '"\\$`'.includes(text[i + 1])) { current += text[i + 1]; i += 2 } else current += text[i++]
      }
      i++
    } else if (c === '\\' && i + 1 < text.length) {
      current += text[i + 1]
      i += 2
    } else { current += c; i++ }
  }
  push()
  return tokens
}

export interface ParsedCurl {
  form: Partial<LiveForm>
  url?: string
  /** env gốc trong curl nếu không phải staging/dev */
  blockedEnv?: string
  warnings: string[]
}

const BODY_FLAGS = new Set(['-d', '--data', '--data-raw', '--data-binary', '--data-ascii', '--data-urlencode'])
const KNOWN_BODY = ['userID', 'agent_id', 'ref_id', 'service_id', 'devicePerformance', 'device_os', 'app_code', 'app_version', 'lang', 'session', 'skipFirstLoadTypes']

export function parseCurl(input: string): ParsedCurl {
  const warnings: string[] = []
  const form: Partial<LiveForm> = {}
  const result: ParsedCurl = { form, warnings }
  const tokens = shellSplit(input.trim())
  if (tokens.length === 0 || tokens[0] !== 'curl') {
    warnings.push('Không phải lệnh curl (phải bắt đầu bằng "curl").')
    return result
  }

  const headers: Record<string, string> = {}
  let bodyText: string | undefined
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i]
    if (t === '-H' || t === '--header') {
      const h = tokens[++i] ?? ''
      const idx = h.indexOf(':')
      if (idx > 0) headers[h.slice(0, idx).trim().toLowerCase()] = h.slice(idx + 1).trim()
    } else if (BODY_FLAGS.has(t)) bodyText = tokens[++i]
    else if (t === '-X' || t === '--request' || t === '-u' || t === '--user' || t === '-b' || t === '--cookie' || t === '-A' || t === '-e' || t === '--url') {
      const value = tokens[++i]
      if (t === '--url') result.url = value
      if (t === '-X' && value?.toUpperCase() !== 'POST') warnings.push(`Method ${value} bị bỏ qua: proxy chỉ gọi POST.`)
      if (t === '-u' || t === '--user' || t === '-b' || t === '--cookie') warnings.push('Credential/cookie của curl không được dùng.')
    } else if (/^https?:\/\//.test(t)) result.url = t
  }

  for (const name of Object.keys(headers)) {
    if (!['content-type', 'app_version', 'env'].includes(name)) warnings.push(`Header "${name}" bị bỏ qua: proxy chỉ forward Content-Type, app_version và env.`)
  }

  const env = headers.env?.toLowerCase()
  if (env === 'staging' || env === 'dev') form.env = env
  else if (env !== undefined) {
    result.blockedEnv = headers.env
    warnings.push(`env "${headers.env}" không được phép: proxy chỉ cho staging hoặc dev. Form giữ env hiện tại.`)
  }
  if (result.url && !/^https:\/\/m\.mservice\.io\/cornerstone-portal-app\/internal\/v1\/app\/?(\?.*)?$/.test(result.url)) {
    warnings.push('URL khác endpoint layout của CNS: proxy luôn gọi đúng endpoint layout, URL trong curl bị bỏ qua.')
  }

  if (bodyText === undefined) {
    warnings.push('curl không có body (-d / --data-raw).')
  } else {
    try {
      const body = JSON.parse(bodyText)
      if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Error('not object')
      const str = (key: keyof LiveForm, value: unknown) => { if (value !== undefined && value !== null) (form as Record<string, unknown>)[key] = String(value) }
      str('userID', body.userID)
      str('agent_id', body.agent_id)
      str('ref_id', body.ref_id)
      str('service_id', body.service_id)
      str('app_code', body.app_code)
      str('app_version', body.app_version ?? headers.app_version)
      str('lang', body.lang)
      str('session', body.session)
      if (body.devicePerformance === 'high-end' || body.devicePerformance === 'low-end') form.devicePerformance = body.devicePerformance
      if (typeof body.device_os === 'string' && ['IOS', 'ANDROID'].includes(body.device_os.toUpperCase())) form.device_os = body.device_os.toUpperCase() as LiveForm['device_os']
      if (Array.isArray(body.skipFirstLoadTypes)) form.skipFirstLoadTypes = body.skipFirstLoadTypes.map(String).join(', ')
      const extra = Object.keys(body).filter(k => !KNOWN_BODY.includes(k))
      if (extra.length) warnings.push(`Trường không có trong form, bị bỏ qua: ${extra.join(', ')}.`)
    } catch {
      warnings.push('Body của curl không phải JSON object hợp lệ.')
    }
  }
  if (form.app_version === undefined && headers.app_version) form.app_version = headers.app_version
  return result
}

/* ------------------------- phân loại response của proxy ------------------------- */

export const PROXY_MISSING_MESSAGE =
  'Proxy /cns-layout chưa chạy: khởi động lại `npm run dev` (proxy mới được thêm vào vite.config.ts), hoặc trên bản deploy thì cần deploy function api/cns-layout.'

export type ProxyOutcome =
  | { kind: 'ok'; json: unknown }
  | { kind: 'proxy-missing'; message: string }
  | { kind: 'proxy-error' | 'upstream-error'; message: string }
  | { kind: 'not-json'; message: string }

/**
 * Phân loại kết quả gọi /cns-layout:
 * - 404/405 hoặc HTML với body rỗng / không phải JSON → proxy chưa được mount (dev server cũ, chưa deploy function);
 * - JSON có `error` + success=false → lỗi của proxy (403 env, 413, 504...), giữ nguyên message của nó;
 * - HTTP lỗi khác → lỗi từ upstream.
 */
export function classifyProxyResponse(status: number, text: string): ProxyOutcome {
  let json: unknown
  let parsed = false
  try { json = JSON.parse(text); parsed = true } catch { /* không phải JSON */ }
  const isObj = parsed && typeof json === 'object' && json !== null

  if (!isObj) {
    const looksHtml = /^\s*</.test(text)
    if (status === 404 || status === 405 || looksHtml) return { kind: 'proxy-missing', message: PROXY_MISSING_MESSAGE }
    return { kind: 'not-json', message: `Response không phải JSON (${text.length} ký tự).` }
  }
  const body = json as { success?: unknown; error?: unknown; message?: unknown }
  const message = typeof body.message === 'string' && body.message ? body.message : `HTTP ${status}`
  if (body.success === false && typeof body.error === 'string') return { kind: 'proxy-error', message }
  if (status < 200 || status >= 300) return { kind: 'upstream-error', message }
  return { kind: 'ok', json }
}

/* -------------------- cảnh báo thiếu service_id / agent_id -------------------- */

export type RequiredKey = 'agent_id'

/**
 * API layout trả lazy_loads rỗng một cách âm thầm khi thiếu agent_id (đã kiểm chứng với staging).
 * service_id luôn được gửi (rỗng cũng được) nên không còn nằm trong danh sách này.
 */
export function missingRequiredFields(form: Pick<LiveForm, 'agent_id'>): RequiredKey[] {
  return normalizeInput(form.agent_id) === '' ? ['agent_id'] : []
}

/** Cảnh báo trước khi gọi (không chặn gọi); null nếu đủ trường */
export function preCallWarning(form: Pick<LiveForm, 'agent_id'>): string | null {
  return missingRequiredFields(form).length ? 'Thiếu agent_id: API sẽ trả lazy_loads rỗng (đã kiểm chứng với staging).' : null
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Sau khi gọi: nếu response thành công mà lazy_loads rỗng, nói rõ trường nào bị thiếu trong request ĐÃ GỬI.
 * `sentBody` là body JSON thực sự gửi đi, `response` là JSON nhận về (dạng bọc hoặc trần). Trả null nếu không rỗng.
 */
export function emptyLayoutHint(sentBody: string, response: unknown): string | null {
  const layout = isRecord(response) && isRecord(response.data) ? response.data : response
  if (isRecord(response) && response.success === false) return null
  if (!isRecord(layout) || !Array.isArray(layout.lazy_loads) || layout.lazy_loads.length > 0) return null

  let sent: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(sentBody)
    if (isRecord(parsed)) sent = parsed
  } catch { /* body không đọc được: coi như không biết trường nào đã gửi */ }
  const agentMissing = sent.agent_id === undefined || sent.agent_id === null || String(sent.agent_id).trim() === ''
  if (agentMissing) {
    return 'lazy_loads rỗng vì request đã gửi thiếu agent_id: API trả rỗng khi thiếu agent_id. Điền agent_id rồi gọi lại.'
  }
  const serviceSent = typeof sent.service_id === 'string' ? `service_id đã gửi: ${JSON.stringify(sent.service_id)}` : 'request không có key service_id (API cần có key này, giá trị rỗng vẫn được)'
  return `lazy_loads rỗng dù request có agent_id: tổ hợp ref_id, service_id và user này không có block nào (${serviceSent}).`
}
