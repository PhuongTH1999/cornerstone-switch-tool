import { useState } from 'react'
import { extractDocTitle, normalizeReleaseType, realChangelog } from '../../lib/packageVersions'
import type { PackageVersion, ReleaseNotesPatch } from '../../lib/packageVersions'
import { RELEASE_TYPE_LABELS, demoteHeadings, dependencyLine } from '../../lib/releaseNotesTemplates'
import ReleaseMarkdown from './ReleaseMarkdown'
import ReleaseNotesForm from './ReleaseNotesForm'
import { formatDate, formatDateTime } from './format'

const ACTION_ANCHOR = 'viec-cac-team-can-lam'

interface Props {
  item: PackageVersion
  packageName: string
  /** Nhãn package trong CHANGELOG_PACKAGES, dùng cho tiêu đề dự phòng */
  packageLabel: string
  isLatest: boolean
  onBack: () => void
  onSave: (patch: ReleaseNotesPatch) => Promise<unknown>
}

export function ReleaseTypeBadge({ item, showUnclassified = false }: { item: PackageVersion; showUnclassified?: boolean }) {
  const type = normalizeReleaseType(item.release_type)
  if (!type) return showUnclassified ? <span className="release-type-badge is-unclassified">Chưa phân loại</span> : null
  return <span className={`release-type-badge is-${type}`}>{RELEASE_TYPE_LABELS[type]}</span>
}

/**
 * Tài liệu release của một version, đọc liền một mạch: `summary` rồi `service_action`.
 * Tiêu đề là `# H1` đầu tiên của `summary`, các mục là heading do người viết đặt; tool chỉ thêm dòng thông tin (byline).
 */
export default function VersionDetail({ item, packageName, packageLabel, isLatest, onBack, onSave }: Props) {
  const [editing, setEditing] = useState(false)
  const [copied, setCopied] = useState(false)
  const { title, body: summary } = extractDocTitle(item.summary?.trim() ? item.summary : '')
  const changelog = realChangelog(item)
  const serviceAction = item.service_action?.trim() ? item.service_action : ''
  const hasSummary = Boolean(summary.trim())

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt('Sao chép link version:', window.location.href)
    }
  }

  return (
    <article className="release-doc">
      <div className="changelog-detail-nav">
        <button type="button" className="changelog-refresh" onClick={onBack}>← Tất cả version</button>
        <div className="changelog-detail-actions">
          <button type="button" className="changelog-refresh" onClick={copyLink}>{copied ? '✓ Đã sao chép link' : '🔗 Sao chép link'}</button>
          {!editing && (
            <button type="button" className="release-form-save" onClick={() => setEditing(true)}>✏️ Chỉnh sửa</button>
          )}
        </div>
      </div>

      <header className="release-doc-header">
        <h1 className="release-doc-title">{title || `${packageLabel} ${item.version}`}</h1>
        <div className="release-doc-byline">
          <ReleaseTypeBadge item={item} showUnclassified />
          {isLatest && <span className="changelog-badge">🆕 mới nhất</span>}
          <code className="release-doc-package">{packageName}@{item.version}</code>
          <span>· Phát hành {formatDate(item.release_date)}</span>
          {item.notes_updated_at && (
            <span>
              · Sửa lần cuối {item.notes_updated_by ? <>bởi <strong>{item.notes_updated_by}</strong> </> : ''}lúc {formatDateTime(item.notes_updated_at)}
            </span>
          )}
          {!editing && serviceAction && <a className="release-doc-jump" href={`#${ACTION_ANCHOR}`}>↓ Việc các team cần làm</a>}
        </div>
      </header>

      {editing ? (
        <ReleaseNotesForm item={item} packageName={packageName} packageLabel={packageLabel} onSave={onSave} onClose={() => setEditing(false)} />
      ) : (
        <div className="release-doc-body">
          {hasSummary ? (
            <ReleaseMarkdown className="is-document">{summary}</ReleaseMarkdown>
          ) : changelog ? (
            <>
              <p className="changelog-section-note">Chưa có tài liệu release, đang hiện changelog tự động lúc publish. Bấm <strong>Chỉnh sửa</strong> để viết tài liệu đầy đủ cho các team.</p>
              <ReleaseMarkdown className="is-document">{demoteHeadings(changelog, 2)}</ReleaseMarkdown>
            </>
          ) : (
            <div className="changelog-empty">
              <p>Chưa có mô tả cho version này.</p>
              <button type="button" className="changelog-refresh" onClick={() => setEditing(true)}>+ Viết tài liệu release</button>
            </div>
          )}

          <section id={ACTION_ANCHOR} className={`release-doc-action ${serviceAction ? '' : 'is-empty'}`}>
            {serviceAction ? (
              <ReleaseMarkdown className="is-document">{serviceAction}</ReleaseMarkdown>
            ) : (
              <div className="changelog-empty">
                <p><strong>Chưa có hướng dẫn cho các team.</strong> Nếu version này có breaking change, bước cấu hình, hay không cần làm gì, hãy ghi lại để các team khác không phải đoán.</p>
                <div className="changelog-dependency">
                  <span>Khai báo trong <code>package.json</code>:</span>
                  <code>{dependencyLine(packageName, item.version)}</code>
                </div>
                <button type="button" className="changelog-refresh" onClick={() => setEditing(true)}>+ Thêm hướng dẫn</button>
              </div>
            )}
          </section>

          {hasSummary && changelog && (
            <details className="changelog-raw">
              <summary>Changelog tự động lúc publish</summary>
              <ReleaseMarkdown className="is-document" headingBase={3}>{changelog}</ReleaseMarkdown>
            </details>
          )}
        </div>
      )}
    </article>
  )
}
