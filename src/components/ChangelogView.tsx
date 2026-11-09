import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useState } from 'react'
import { CHANGELOG_PACKAGES } from '../config/api'
import { usePackageVersions } from '../hooks/usePackageVersions'

const formatDate = (value: string) => {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
}

export default function ChangelogView() {
  const [selected, setSelected] = useState(CHANGELOG_PACKAGES[0].name)
  const pkg = CHANGELOG_PACKAGES.find(item => item.name === selected) ?? CHANGELOG_PACKAGES[0]
  const { versions, packageName, totalVersions, loading, error, reload } = usePackageVersions(pkg)

  const switcher = (
    <div className="changelog-tabs" role="tablist">
      {CHANGELOG_PACKAGES.map(item => (
        <button
          key={item.name}
          role="tab"
          aria-selected={item.name === pkg.name}
          className={`changelog-tab ${item.name === pkg.name ? 'active' : ''}`}
          onClick={() => setSelected(item.name)}
        >
          {item.label}
        </button>
      ))}
    </div>
  )

  if (loading) {
    return <div className="changelog-view">{switcher}<div className="docs-loading">Đang tải changelog...</div></div>
  }

  if (error) {
    return (
      <div className="changelog-error">
        {switcher}
        <p>❌ Không tải được changelog: {error}</p>
        <button className="changelog-refresh" onClick={reload}>
          Thử lại
        </button>
      </div>
    )
  }

  return (
    <div className="changelog-view">
      {switcher}
      <div className="changelog-toolbar">
        <div className="changelog-meta">
          <span className="changelog-package">{packageName || `${pkg.scope}/${pkg.name}`}</span>
          <span className="changelog-count">{totalVersions} versions</span>
        </div>
        <button className="changelog-refresh" onClick={reload}>
          ↻ Làm mới
        </button>
      </div>

      {versions.length === 0 ? (
        <div className="docs-loading">
          Chưa có version nào được publish cho <code>{pkg.scope}/{pkg.name}</code>. Changelog sẽ xuất hiện sau lần release đầu tiên.
        </div>
      ) : (
        <ol className="changelog-timeline">
          {versions.map((item, index) => (
            <li key={item.version} className="changelog-item">
              <span className="changelog-dot" />
              <div className="changelog-card">
                <div className="changelog-card-header">
                  <h3 className="changelog-version">{item.version}</h3>
                  {index === 0 && <span className="changelog-badge">🆕 mới nhất</span>}
                  <span className="changelog-date">{formatDate(item.release_date)}</span>
                </div>
                <div className="markdown-body changelog-md">
                  {item.changelog?.trim() ? (
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{item.changelog}</ReactMarkdown>
                  ) : (
                    <p>🧹 Bảo trì nội bộ, không có thay đổi tính năng.</p>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
