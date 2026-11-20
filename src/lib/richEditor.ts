import { remarkStringifyOptionsCtx } from '@milkdown/core'
import type { Ctx } from '@milkdown/ctx'
import { commonmark, remarkPreserveEmptyLinePlugin } from '@milkdown/preset-commonmark'
import { gfm } from '@milkdown/preset-gfm'

/**
 * Plugin markdown của trình soạn thảo release notes: CommonMark + GFM (bảng, gạch ngang, task list).
 * Bỏ plugin chèn `<br />` cho dòng trống để dữ liệu lưu là GFM sạch.
 */
export const releaseMarkdownPlugins = [
  ...commonmark.filter(plugin => plugin !== remarkPreserveEmptyLinePlugin.plugin && plugin !== remarkPreserveEmptyLinePlugin.options),
  ...gfm,
]

/** Cách ghi markdown: gạch đầu dòng `-` như phần lớn changelog hiện có */
export function configureReleaseMarkdown(ctx: Ctx) {
  ctx.update(remarkStringifyOptionsCtx, options => ({ ...options, bullet: '-' as const }))
}

/** Link trong release notes: chỉ http(s), mailto hoặc đường dẫn nội bộ của tool */
export function isSafeLinkHref(href: string): boolean {
  const value = href.trim()
  if (!value || /\s/.test(value)) return false
  if (value.startsWith('/') && !value.startsWith('//')) return true
  if (value.startsWith('#')) return true
  return /^(https?:\/\/[^/\s]+|mailto:[^\s]+)/i.test(value)
}
