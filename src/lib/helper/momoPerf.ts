// The momo-perf file for `setup android|iphone|all`. The page only saves it: the command in the person's Terminal
// installs only a file in Downloads whose SHA-256 is the code they paste there. The code comes from App Hub, since any
// website can put a file with this name in Downloads.

/** The only names the helper looks for. */
const NAME_RE = /^momo-perf-cli-\d[\w.+-]*\.tgz$/
const LOAD_MS = 60_000
const BROKEN = 'File momo-perf tải về bị hỏng nên chưa được lưu. Hãy tải lại.'

export interface PerfFile { name: string, bytes: Uint8Array<ArrayBuffer>, sha256: string }

const refusal = (status: number): string =>
  (status === 401 ? 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.'
    : status === 403 ? 'Bạn chưa có quyền vào Automation nên không tải được momo-perf.'
      : status === 404 || status === 503 ? 'Máy chủ chưa có file momo-perf. Hãy báo người quản lý Automation.'
        : 'Chưa tải được momo-perf. Hãy thử lại sau.')

async function fileOf(body: unknown): Promise<PerfFile> {
  const { name, sha256, data } = (body ?? {}) as Record<string, unknown>
  if (typeof name !== 'string' || !NAME_RE.test(name) || typeof sha256 !== 'string' || typeof data !== 'string') throw new Error(BROKEN)
  let bytes: Uint8Array<ArrayBuffer>
  try { bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0)) } catch { throw new Error(BROKEN) }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
  if (hex !== sha256.toLowerCase()) throw new Error(BROKEN)
  return { name, bytes, sha256: hex }
}

/** api: the App Hub API address; token: the person's App Hub session. The error's message is ready to show. */
export async function loadMomoPerf(api: string, token: string | null): Promise<PerfFile> {
  let response: Response
  let body: unknown
  try {
    response = await fetch(`${api}/automation/cli`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(LOAD_MS) })
    body = await response.json().catch(() => null)
  } catch { throw new Error('Không kết nối được máy chủ để tải momo-perf.') }
  if (!response.ok) throw new Error(refusal(response.status))
  return fileOf(body)
}

export function saveFile({ name, bytes }: PerfFile): void {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/gzip' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
