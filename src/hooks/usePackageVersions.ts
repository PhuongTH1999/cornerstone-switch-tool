import { notifyRequestError } from '../lib/requestFeedback'
import { request } from '../lib/http'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { CHANGELOG_PACKAGE, REGISTRY_API_URL } from '../config/api'
import type { ChangelogPackage } from '../config/api'
import { PACKAGE_NOT_FOUND_STATUS, parseVersionsResponse } from '../lib/packageVersions'
import type { PackageVersion, VersionsResponse } from '../lib/packageVersions'

export type { PackageVersion }

/** Mới nhất lên đầu: theo release_date, tie-break bằng so sánh version numeric-aware */
const compareVersions = (a: PackageVersion, b: PackageVersion) => {
  const byDate = new Date(b.release_date).getTime() - new Date(a.release_date).getTime()
  if (byDate) return byDate
  return b.version.localeCompare(a.version, undefined, { numeric: true })
}

/** Lấy danh sách version + changelog của package từ registry API */
export function usePackageVersions(pkg: Pick<ChangelogPackage, 'scope' | 'name'> = CHANGELOG_PACKAGE) {
  const [data, setData] = useState<VersionsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const { scope, name } = pkg

  const reload = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const response = await request(`${REGISTRY_API_URL}/packages/${scope}/${name}/versions`, {}, { passStatuses: [PACKAGE_NOT_FOUND_STATUS] })
      const body = await response.json().catch(() => null)
      setData(parseVersionsResponse(response.status, body, `@${scope}/${name}`))
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Không tải được dữ liệu version'
      setError(message)
      notifyRequestError(message)
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [scope, name])

  useEffect(() => {
    reload()
  }, [reload])

  const versions = useMemo(
    () => (data ? [...data.versions].sort(compareVersions) : []),
    [data]
  )

  return {
    versions,
    latest: versions[0] ?? null,
    packageName: data?.package_name ?? '',
    totalVersions: data?.total_versions ?? versions.length,
    loading,
    error,
    reload,
  }
}
