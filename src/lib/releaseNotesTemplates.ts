import type { ReleaseType } from './packageVersions'

export const RELEASE_TYPE_LABELS: Record<ReleaseType, string> = {
  feature: '✨ Feature',
  hotfix: '🩹 Hotfix',
}

export const RELEASE_TYPE_HINTS: Record<ReleaseType, string> = {
  feature: 'Thêm hoặc đổi tính năng',
  hotfix: 'Sửa lỗi gấp, không đổi API',
}

/** Tiêu đề gợi ý cho khung mẫu (`# H1` đầu tài liệu); người viết sửa tự do */
export const suggestedDocTitle = (packageLabel: string, version: string) =>
  `${packageLabel} ${version} — Có gì mới & các team cần làm gì`

/** Dòng khai báo dependency để service ghim đúng version này */
export const dependencyLine = (packageName: string, version: string) => `"${packageName}": "${version}"`

const isFence = (line: string) => /^\s{0,3}(```|~~~)/.test(line)

/** Hạ heading xuống ít nhất `minLevel` (bỏ qua code block) để changelog cũ nằm gọn dưới một mục */
export function demoteHeadings(markdown: string, minLevel = 3): string {
  let inFence = false
  return markdown.split('\n').map(line => {
    if (isFence(line)) inFence = !inFence
    if (inFence) return line
    const match = /^(\s{0,3})(#{1,6})(\s.*)?$/.exec(line)
    if (!match) return line
    const level = Math.min(6, Math.max(minLevel, match[2].length))
    return `${match[1]}${'#'.repeat(level)}${match[3] ?? ''}`
  }).join('\n')
}

/**
 * Mẫu phần đầu tài liệu (trường `summary`): tiêu đề H1 gợi ý, "Tóm tắt", "Thay đổi gì".
 * Mọi heading là nội dung thường, người viết đổi tên, bỏ hay thêm mục tuỳ ý.
 * Có changelog tự động thì đặt nó dưới "Thay đổi gì" làm nguyên liệu, không bỏ đi.
 */
export function summaryTemplate(packageLabel: string, version: string, changelog?: string | null): string {
  const legacy = changelog?.trim()
  return [
    `# ${suggestedDocTitle(packageLabel, version)}`,
    '',
    '## Tóm tắt',
    '',
    '_Một đoạn ngắn: version này sửa hoặc thêm gì, áp dụng cho app version nào, API và props có đổi không._',
    '',
    '- **Ai bị ảnh hưởng:** …',
    '- **Cần làm:** …',
    '- **App ngoài phạm vi:** …',
    '',
    '## Thay đổi gì',
    '',
    '| Hạng mục | Thay đổi |',
    '| --- | --- |',
    '| … | … |',
    '',
    ...(legacy ? ['_Changelog tự động lúc publish, chuyển vào bảng trên rồi xoá phần này:_', '', demoteHeadings(legacy), ''] : []),
    'Xem diff đầy đủ: _(link compare)_',
    '',
  ].join('\n')
}

/** Mẫu phần sau của tài liệu (trường `service_action`): "Các team cần làm gì" + "Lưu ý" */
export const serviceActionTemplate = (packageName: string, version: string) => [
  '## Các team cần làm gì',
  '',
  `- [ ] Cập nhật \`package.json\` lên đúng \`${version}\``,
  '- [ ] Chạy `yarn install`',
  '- [ ] …',
  '',
  '```json',
  dependencyLine(packageName, version),
  '```',
  '',
  '## Lưu ý',
  '',
  '- **…:** …',
  '',
].join('\n')

/** Câu trả lời rõ ràng khi service không phải sửa code, vẫn giữ đúng khung tài liệu */
export const noActionTemplate = (packageName: string, version: string) => [
  '## Các team cần làm gì',
  '',
  '✅ **Không cần thay đổi code.** API và props không đổi, chỉ cần nâng version rồi test lại.',
  '',
  `- [ ] Cập nhật \`package.json\` lên đúng \`${version}\``,
  '- [ ] Chạy `yarn install`',
  '- [ ] Test lại các màn hình dùng package này',
  '',
  '```json',
  dependencyLine(packageName, version),
  '```',
  '',
].join('\n')
