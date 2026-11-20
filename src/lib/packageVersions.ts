export type ReleaseType = 'feature' | 'hotfix'

export const RELEASE_TYPES: ReleaseType[] = ['feature', 'hotfix']

export interface PackageVersion {
  version: string
  release_date: string
  changelog: string
  created_at: string
  /** Các trường release notes viết tay; API cũ chưa trả về nên luôn tuỳ chọn */
  release_type?: ReleaseType | null
  /** Markdown: version này làm gì */
  summary?: string | null
  /** Markdown: service cần làm gì để dùng version này */
  service_action?: string | null
  notes_updated_at?: string | null
  notes_updated_by?: string | null
}

export interface VersionsResponse {
  success: boolean
  package_name: string
  total_versions: number
  versions: PackageVersion[]
  message?: string
}

/** Registry trả 404 {"error":"Package not found"} khi package chưa từng được sync */
export const PACKAGE_NOT_FOUND_STATUS = 404

/** Giới hạn độ dài mỗi trường markdown, khớp với validate của be-platform */
export const NOTES_MAX_LENGTH = 50000

const errorDetail = (data: { error?: unknown; message?: unknown } | null) =>
  typeof data?.error === 'string' ? data.error : typeof data?.message === 'string' ? data.message : ''

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : null)

/** Chỉ nhận đúng 'feature' | 'hotfix'; giá trị khác coi như chưa phân loại, không đoán */
export const normalizeReleaseType = (value: unknown): ReleaseType | null =>
  RELEASE_TYPES.includes(value as ReleaseType) ? value as ReleaseType : null

/** Chuẩn hoá một version từ API: trường thiếu hoặc rỗng thành null */
export function normalizeVersion(raw: PackageVersion): PackageVersion {
  return {
    ...raw,
    changelog: typeof raw.changelog === 'string' ? raw.changelog : '',
    release_type: normalizeReleaseType(raw.release_type),
    summary: text(raw.summary),
    service_action: text(raw.service_action),
    notes_updated_at: text(raw.notes_updated_at),
    notes_updated_by: text(raw.notes_updated_by),
  }
}

/**
 * Chuyển response của GET /packages/:scope/:name/versions thành dữ liệu hiển thị.
 * Package chưa có version nào (404 "Package not found") là trạng thái rỗng, không phải lỗi;
 * mọi trường hợp khác (404 khác, 5xx, success=false) vẫn ném lỗi.
 */
export function parseVersionsResponse(status: number, body: unknown, fallbackName: string): VersionsResponse {
  const data = body as Partial<VersionsResponse> & { error?: unknown } | null
  if (status === PACKAGE_NOT_FOUND_STATUS && data?.error === 'Package not found') {
    return { success: true, package_name: fallbackName, total_versions: 0, versions: [] }
  }
  if (status < 200 || status >= 300) {
    throw new Error(errorDetail(data) || `HTTP ${status}`)
  }
  if (!data?.success) throw new Error(data?.message || 'API trả về success = false')
  const versions = Array.isArray(data.versions) ? data.versions.map(normalizeVersion) : []
  return { ...data, versions } as VersionsResponse
}

export interface ReleaseNotesDraft {
  release_type: ReleaseType | null
  summary: string
  service_action: string
}

/** Body của PATCH /packages/:scope/:name/versions/:version: thiếu key = giữ nguyên, null = xoá */
export interface ReleaseNotesPatch {
  release_type?: ReleaseType | null
  summary?: string | null
  service_action?: string | null
  updated_by?: string
}

export const draftFromVersion = (item: PackageVersion): ReleaseNotesDraft => ({
  release_type: normalizeReleaseType(item.release_type),
  summary: item.summary ?? '',
  service_action: item.service_action ?? '',
})

const blankToNull = (value: string | null | undefined) => (value && value.trim() ? value : null)

/**
 * Chỉ gửi các trường đã đổi; nội dung gửi nguyên văn (be-platform lưu verbatim), rỗng gửi null để xoá.
 * `baseline` là nội dung lúc mở form (có thể là mẫu soạn sẵn): trường còn y như baseline thì không gửi,
 * nên mẫu chỉ được lưu khi người dùng đã sửa. Không đổi gì thì trả null.
 */
export function buildNotesPatch(
  item: PackageVersion,
  draft: ReleaseNotesDraft,
  updatedBy?: string,
  baseline: ReleaseNotesDraft = draftFromVersion(item),
): ReleaseNotesPatch | null {
  const patch: ReleaseNotesPatch = {}
  const releaseType = normalizeReleaseType(draft.release_type)
  if (releaseType !== normalizeReleaseType(item.release_type)) patch.release_type = releaseType
  for (const key of ['summary', 'service_action'] as const) {
    if (draft[key] === baseline[key]) continue
    const next = blankToNull(draft[key])
    if (next !== blankToNull(item[key])) patch[key] = next
  }
  if (Object.keys(patch).length === 0) return null
  const by = updatedBy?.trim()
  if (by) patch.updated_by = by
  return patch
}

/** Lỗi validate phía client, trả về câu báo tiếng Việt hoặc chuỗi rỗng nếu hợp lệ */
export function validateDraft(draft: ReleaseNotesDraft): string {
  const limit = NOTES_MAX_LENGTH.toLocaleString('vi-VN')
  if (draft.summary.length > NOTES_MAX_LENGTH) return `Phần đầu tài liệu dài quá ${limit} ký tự.`
  if (draft.service_action.length > NOTES_MAX_LENGTH) return `Phần các team cần làm dài quá ${limit} ký tự.`
  return ''
}

/** Đọc response PATCH: { success: true, version: <row> } (chấp nhận cả `data`) */
export function parsePatchResponse(status: number, body: unknown): PackageVersion {
  const data = body as { success?: boolean; version?: unknown; data?: unknown; error?: unknown; message?: unknown } | null
  if (status < 200 || status >= 300) throw new Error(errorDetail(data) || `HTTP ${status}`)
  if (!data?.success) throw new Error(errorDetail(data) || 'API trả về success = false')
  const row = [data.version, data.data].find(value => value && typeof value === 'object' && typeof (value as PackageVersion).version === 'string')
  if (!row) throw new Error('API không trả về version vừa cập nhật')
  return normalizeVersion(row as PackageVersion)
}

const isFenceLine = (line: string) => /^\s{0,3}(```|~~~)/.test(line)
const isHeadingLine = (line: string) => /^\s{0,3}#{1,6}(\s|$)/.test(line)

/** Bỏ ký hiệu markdown của một dòng (heading, list, checklist, link, code, đậm/nghiêng, HTML) */
function plainLine(line: string): string {
  return line
    .trim()
    .replace(/^#{1,6}\s+/, '')
    .replace(/\s+#+\s*$/, '')
    .replace(/^>\s?/, '')
    .replace(/^([-*+]|\d+[.)])(\s+|$)(\[[ xX]\]\s+)?/, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__|~~)(.*?)\1/g, '$2')
    .replace(/(^|\W)[*_]([^*_]+)[*_](?=\W|$)/g, '$1$2')
    .replace(/<[^>]+>/g, '')
    .trim()
}

/**
 * Tiêu đề tài liệu là heading `# H1` đầu tiên (ngoài code block) của `summary`, do người viết tự đặt.
 * Trả về tiêu đề dạng chữ thuần và phần nội dung còn lại (đã bỏ dòng H1 đó).
 */
export function extractDocTitle(markdown: string | null | undefined): { title: string | null; body: string } {
  const lines = (markdown ?? '').split('\n')
  let inFence = false
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (isFenceLine(line)) inFence = !inFence
    if (inFence || !/^\s{0,3}#\s+\S/.test(line)) continue
    const title = plainLine(line)
    if (!title) continue
    const body = [...lines.slice(0, index), ...lines.slice(index + 1)].join('\n').replace(/^\s*\n/, '')
    return { title, body }
  }
  return { title: null, body: markdown ?? '' }
}

/**
 * Câu thật đầu tiên của markdown để hiện một dòng trong danh sách:
 * bỏ heading, code block, bảng, đường kẻ; cắt ở dấu kết câu đầu tiên.
 */
export function firstSentence(markdown: string | null | undefined, maxLength = 160): string {
  let inFence = false
  let text = ''
  for (const raw of (markdown ?? '').split('\n')) {
    if (isFenceLine(raw)) {
      inFence = !inFence
      continue
    }
    const line = raw.trim()
    if (inFence || !line || isHeadingLine(line) || line.startsWith('|') || /^[\s|:*_-]+$/.test(line)) continue
    text = plainLine(line)
    if (text) break
  }
  const sentence = /^(.+?[.!?…])(\s|$)/.exec(text)?.[1] ?? text
  if (sentence.length <= maxLength) return sentence
  return `${sentence.slice(0, maxLength - 1).trimEnd()}…`
}

/**
 * Changelog tự động "thật" của một version. Script publish gửi đúng `Release <version>` khi CHANGELOG.md
 * không có mục cho version đó; câu giữ chỗ này (và chuỗi rỗng) coi như không có changelog.
 */
export function realChangelog(item: Pick<PackageVersion, 'version' | 'changelog'>): string {
  const text = item.changelog?.trim() ?? ''
  if (!text) return ''
  const line = text.replace(/^#{1,6}\s*/, '').replace(/\s*#+$/, '').trim()
  const match = /^release\s+v?(\S+)$/i.exec(line)
  const version = item.version.trim().replace(/^v/i, '')
  return match && match[1].toLowerCase() === version.toLowerCase() ? '' : text
}

/** Một dòng "thay đổi gì" cho thẻ trong danh sách: câu đầu của summary (bỏ H1), không có thì từ changelog thật */
export const listSummary = (item: PackageVersion) =>
  firstSentence(extractDocTitle(item.summary).body) || firstSentence(realChangelog(item))

/** Câu báo lỗi lưu dễ hiểu cho các lỗi đã biết của be-platform; giữ nguyên câu gốc trong ngoặc */
const SAVE_ERRORS: [RegExp, string][] = [
  [/storage is not initialized/i, 'Server chưa sẵn sàng lưu release notes (be-platform chưa chạy migration). Nhờ team be-platform hoàn tất deploy rồi thử lại.'],
  [/^Version not found$/i, 'Server không có version này. Có thể version chưa được script publish sync lên.'],
  [/^Package not found$/i, 'Server không có package này.'],
  [/larger than 256 KB|Request body too large/i, 'Nội dung quá lớn: mỗi phần tối đa 256 KB. Hãy rút gọn rồi lưu lại.'],
]

export function friendlySaveError(message: string): string {
  const known = SAVE_ERRORS.find(([pattern]) => pattern.test(message.trim()))
  return known ? `${known[1]} (${message})` : message
}

/** Tìm version theo đúng chuỗi version (kể cả bản pre-release) */
export const findVersion = (versions: PackageVersion[], version: string | null) =>
  version ? versions.find(item => item.version === version) ?? null : null

/** Các trường PATCH được phép đổi; phần còn lại (ngày, changelog) giữ như GET để thứ tự danh sách không nhảy */
const NOTES_FIELDS = ['release_type', 'summary', 'service_action', 'notes_updated_at', 'notes_updated_by'] as const

/** Gắn release notes vừa lưu vào đúng version trong danh sách */
export const replaceVersion = (versions: PackageVersion[], updated: PackageVersion) =>
  versions.map(item => {
    if (item.version !== updated.version) return item
    const next = { ...item }
    for (const key of NOTES_FIELDS) next[key] = updated[key] as never
    return next
  })

/** URL PATCH release notes của một version; version được encode vì có thể chứa `+` */
export const versionNotesUrl = (baseUrl: string, scope: string, name: string, version: string) =>
  `${baseUrl}/packages/${scope}/${name}/versions/${encodeURIComponent(version)}`
