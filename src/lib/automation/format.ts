import type { Platform, RunStatus, RunSummary } from './client'

export const PKG_LABEL: Record<string, string> = { 'promotion-hub': 'Promotion Hub', 'native-widget': 'Cornerstone (native-widget)' }
export const PLAT_LABEL: Record<Platform, string> = { android: 'Android', ios: 'iOS' }
export const STATUS_TEXT: Record<RunStatus, string> = { running: 'Đang chạy', done: 'Xong', stale: 'Dừng giữa chừng' }
export const STATUS_TAG: Record<RunStatus, string> = { running: 'tag-info', done: 'tag-success', stale: 'tag-warning' }
export const SOURCE_TEXT: Record<RunSummary['source'], string> = { cli: 'CLI', upload: 'Gửi từ web', runner: 'Máy chạy tự động' }

/** Below this many samples P90 is close to the maximum, so the page says so. */
export const FEW_SAMPLES = 10

export const pkgLabel = (pkg: string) => PKG_LABEL[pkg] ?? pkg
export const msText = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? '—' : `${value.toLocaleString('vi-VN', { maximumFractionDigits: 1 })} ms`
export const numText = (value: number) => value.toLocaleString('vi-VN', { maximumFractionDigits: 1 })

export function timeText(iso: string | null | undefined): string {
  const date = new Date(iso ?? '')
  return Number.isNaN(date.getTime()) ? '—'
    : date.toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}
export const deviceText = (run: RunSummary) => run.device?.model || run.device?.id || 'Không rõ máy'
export const osText = (run: RunSummary) => run.device?.os || (run.plat ? PLAT_LABEL[run.plat] : '—')
export const appText = (run: RunSummary) =>
  [run.app?.version, run.app?.build && `(${run.app.build})`].filter(Boolean).join(' ') || run.app?.id || '—'
export const personText = (run: RunSummary) => run.createdBy.name || run.createdBy.email.split('@')[0]
export const runTitle = (run: RunSummary) => run.label || `${deviceText(run)} · ${timeText(run.startedAt ?? run.createdAt)}`
