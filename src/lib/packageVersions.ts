export interface PackageVersion {
  version: string
  release_date: string
  changelog: string
  created_at: string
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
    const detail = typeof data?.error === 'string' ? data.error : typeof data?.message === 'string' ? data.message : ''
    throw new Error(detail || `HTTP ${status}`)
  }
  if (!data?.success) throw new Error(data?.message || 'API trả về success = false')
  return data as VersionsResponse
}
