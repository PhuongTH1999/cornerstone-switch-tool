import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { Outlet } from 'react-router-dom'
import { parseLog, type ParsedLog } from '../lib/feedbackLog/parse'
import { analyzeLog, type LogOverview } from '../lib/feedbackLog/analyze'
import { analyzeCornerstone, type CnsReport } from '../lib/feedbackLog/cornerstone'
import type { FeedbackDetail } from '../lib/webadmin/feedbackProxy'

/** Files larger than this are refused: the whole log is parsed in the browser tab. */
export const MAX_LOG_BYTES = 30 * 1024 * 1024

export interface LoadedLog {
  fileName: string
  fileSize: number
  /** Where the log came from when it was not a dropped file, e.g. "Webadmin · Production · #6084552". */
  origin?: string
  /** Screenshots attached to the feedback (Webadmin, momocdn.net links only) */
  images?: string[]
  /** The feedback as Webadmin stores it: what the user wrote even when the log has no report line */
  detail?: FeedbackDetail
  /** Values App Hub Helper masked before the text got here; the parser cannot count those */
  maskedBefore?: number
  parsed: ParsedLog
  overview: LogOverview
  cns: CnsReport
}

interface FeedbackLogState {
  log: LoadedLog | null
  loading: boolean
  error: string
  load: (file: File) => Promise<void>
  /** Loads log text fetched elsewhere (Webadmin). Throws on an empty or unreadable log. */
  loadText: (text: string, fileName: string, origin: string, detail?: FeedbackDetail, maskedBefore?: number) => Promise<void>
  clear: () => void
}

const FeedbackLogContext = createContext<FeedbackLogState | null>(null)

export function analyzeText(text: string, fileName: string, fileSize: number): LoadedLog {
  const parsed = parseLog(text)
  if (!parsed.entries.length) throw new Error('Không thấy dòng log nào. File cần có dạng "2026-12-10 23:39:02:168 GMT+07:00 WARNING …".')
  const overview = analyzeLog(parsed)
  return { fileName, fileSize, parsed, overview, cns: analyzeCornerstone(parsed, overview.appNames) }
}

/**
 * The log the user imported, shared by the Miniapp tabs (overview, full log, Cornerstone).
 * Kept in memory only: nothing is uploaded or saved, and it is gone on reload.
 */
export function FeedbackLogProvider({ children, initial = null }: { children?: ReactNode, initial?: LoadedLog | null }) {
  const [log, setLog] = useState<LoadedLog | null>(initial)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async (file: File) => {
    setError('')
    if (file.size > MAX_LOG_BYTES) {
      setError(`File nặng ${(file.size / 1024 / 1024).toFixed(1)} MB, quá giới hạn 30 MB.`)
      return
    }
    setLoading(true)
    try {
      const text = await file.text()
      // Let the "Đang đọc…" state paint before the synchronous parse
      await new Promise(resolve => setTimeout(resolve, 0))
      setLog(analyzeText(text, file.name, file.size))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không đọc được file.')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadText = useCallback(async (text: string, fileName: string, origin: string, detail?: FeedbackDetail, maskedBefore?: number) => {
    setError('')
    // Let the caller's loading state paint before the synchronous parse
    await new Promise(resolve => setTimeout(resolve, 0))
    setLog({ ...analyzeText(text, fileName, new TextEncoder().encode(text).length), origin, images: detail?.images ?? [], detail, maskedBefore })
  }, [])

  const clear = useCallback(() => { setLog(null); setError('') }, [])
  const value = useMemo(() => ({ log, loading, error, load, loadText, clear }), [log, loading, error, load, loadText, clear])

  return <FeedbackLogContext.Provider value={value}>{children ?? <Outlet />}</FeedbackLogContext.Provider>
}

export function useFeedbackLog(): FeedbackLogState {
  const ctx = useContext(FeedbackLogContext)
  if (!ctx) throw new Error('useFeedbackLog must be used inside FeedbackLogProvider')
  return ctx
}
