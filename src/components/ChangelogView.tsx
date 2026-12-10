import { Link, useSearchParams } from 'react-router-dom'
import { CHANGELOG_PACKAGES } from '../config/api'
import { usePackageVersions } from '../hooks/usePackageVersions'
import { findVersion, firstSentence, listSummary } from '../lib/packageVersions'
import VersionDetail, { ReleaseTypeBadge } from './changelog/VersionDetail'
import { formatDate } from './changelog/format'

/** Link chia sẻ được: /cornerstone/docs?doc=changelog&pkg=<name>&version=<version> */
const changelogSearch = (pkg: string, version?: string) => {
  const params = new URLSearchParams({ doc: 'changelog', pkg })
  if (version) params.set('version', version)
  return `?${params.toString()}`
}

export default function ChangelogView() {
  const [searchParams, setSearchParams] = useSearchParams()
  const pkg = CHANGELOG_PACKAGES.find(item => item.name === searchParams.get('pkg')) ?? CHANGELOG_PACKAGES[0]
  const selectedVersion = searchParams.get('version')
  const { versions, packageName, totalVersions, loading, error, reload, saveNotes } = usePackageVersions(pkg)
  const displayName = packageName || `@${pkg.scope}/${pkg.name}`

  const switcher = (
    <div className="changelog-tabs" role="tablist">
      {CHANGELOG_PACKAGES.map(item => (
        <button
          key={item.name}
          role="tab"
          aria-selected={item.name === pkg.name}
          className={`changelog-tab ${item.name === pkg.name ? 'active' : ''}`}
          onClick={() => setSearchParams(new URLSearchParams(changelogSearch(item.name)))}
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
        <p>Không tải được changelog: {error}</p>
        <button className="changelog-refresh" onClick={reload}>
          Thử lại
        </button>
      </div>
    )
  }

  const backToList = () => setSearchParams(new URLSearchParams(changelogSearch(pkg.name)))

  if (selectedVersion) {
    const item = findVersion(versions, selectedVersion)
    return (
      <div className="changelog-view">
        {switcher}
        {item ? (
          <VersionDetail
            key={`${pkg.name}@${item.version}`}
            item={item}
            packageName={displayName}
            packageLabel={pkg.label}
            isLatest={versions[0]?.version === item.version}
            onBack={backToList}
            onSave={patch => saveNotes(item.version, patch)}
          />
        ) : (
          <div className="changelog-error">
            <p>Không tìm thấy version <code>{selectedVersion}</code> của <code>{displayName}</code>.</p>
            <button className="changelog-refresh" onClick={backToList}>← Tất cả version</button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="changelog-view">
      {switcher}
      <div className="changelog-toolbar">
        <div className="changelog-meta">
          <span className="changelog-package">{displayName}</span>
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
          {versions.map((item, index) => {
            const changed = listSummary(item)
            const action = firstSentence(item.service_action, 120)
            return (
              <li key={item.version} className="changelog-item">
                <span className={`changelog-dot ${item.release_type ? `is-${item.release_type}` : ''}`} />
                <Link className="changelog-card is-link" to={{ search: changelogSearch(pkg.name, item.version) }}>
                  <div className="changelog-card-header">
                    <h3 className="changelog-version">{item.version}</h3>
                    {index === 0 && <span className="changelog-badge">🆕 mới nhất</span>}
                    <ReleaseTypeBadge item={item} />
                    <span className="changelog-date">{formatDate(item.release_date)}</span>
                  </div>
                  <p className="changelog-excerpt">{changed || 'Chưa có mô tả cho version này.'}</p>
                  {action && <p className="changelog-excerpt is-action"><strong>Service cần làm:</strong> {action}</p>}
                  <span className="changelog-more">Xem chi tiết →</span>
                </Link>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
