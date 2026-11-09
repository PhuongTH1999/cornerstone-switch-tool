const PROD_API_URL = 'https://yepswakp3nxo4qoeynn74xhnt40wqlia.lambda-url.us-east-1.on.aws/api'
const configuredApiUrl = import.meta.env.VITE_API_URL?.trim()

/** Debug gọi Vite proxy `/api` → localhost:3000; production gọi backend AWS Lambda. */
const API_BASE_URL = import.meta.env.DEV
  ? configuredApiUrl || '/api'
  : configuredApiUrl && configuredApiUrl !== '/api'
    ? configuredApiUrl
    : PROD_API_URL

/** Registry API phục vụ danh sách version + changelog của package */
export const REGISTRY_API_URL =
  import.meta.env.VITE_REGISTRY_API_URL || API_BASE_URL

export interface ChangelogPackage {
  scope: string
  name: string
  /** Nhãn hiển thị ở bộ chuyển package của tab ChangeLog */
  label: string
}

/** Các package có changelog ở tab ChangeLog; phần tử đầu là mặc định */
export const CHANGELOG_PACKAGES: ChangelogPackage[] = [
  { scope: 'momo-platform', name: 'cornerstone-native', label: 'Mini App (cornerstone-native)' },
  { scope: 'momo-platform', name: 'native-widget', label: 'Native / KMM (native-widget)' },
]

export const CHANGELOG_PACKAGE = CHANGELOG_PACKAGES[0]

export default API_BASE_URL
