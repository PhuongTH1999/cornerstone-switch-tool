// Rules for the team AI on the web: who may use it and what history the browser may send.
// Pure functions, shared by the Vercel function (api/team-ai.ts), the dev server and the tests.

/** Path of the team AI on the deployed site (vercel.json sends it to api/team-ai.ts). */
export const TEAM_AI_PATH = '/team-ai'
/** The module whose Manager level opens the team AI. Hub owners and admins have it everywhere. */
export const TEAM_AI_MODULE = 'miniapp'

export const MAX_TURNS = 24
export const MAX_MESSAGE_CHARS = 6000
export const MAX_HISTORY_CHARS = 60000

export type TeamDenied = 'not_member' | 'no_level'

/** From the hub session (/hub/auth/me): only active members with Manager on Miniapp. */
export function teamAccess(session: unknown): { ok: true, email: string } | { ok: false, reason: TeamDenied } {
  const s = (session ?? {}) as { state?: unknown, access?: Record<string, unknown>, identity?: { email?: unknown } }
  if (s.state !== 'active') return { ok: false, reason: 'not_member' }
  if (s.access?.[TEAM_AI_MODULE] !== 'manage') return { ok: false, reason: 'no_level' }
  return { ok: true, email: typeof s.identity?.email === 'string' ? s.identity.email : '' }
}

export interface TeamTurn { role: 'user' | 'assistant', text: string }

/**
 * The conversation as the browser sends it, made safe to forward: text only, roles alternate starting and
 * ending with the person, each message and the whole history capped (oldest turns dropped first).
 * Returns null when nothing is left to ask.
 */
export function cleanHistory(raw: unknown): TeamTurn[] | null {
  if (!Array.isArray(raw)) return null
  const turns: TeamTurn[] = []
  for (const item of raw.slice(-MAX_TURNS * 2)) {
    const m = (item ?? {}) as { role?: unknown, text?: unknown }
    if ((m.role !== 'user' && m.role !== 'assistant') || typeof m.text !== 'string') continue
    const text = m.text.trim().slice(0, MAX_MESSAGE_CHARS)
    if (!text) continue
    const last = turns[turns.length - 1]
    // Two in a row from the same side (an error cut an answer): join them
    if (last && last.role === m.role) last.text = `${last.text}\n\n${text}`.slice(0, MAX_MESSAGE_CHARS)
    else turns.push({ role: m.role, text })
  }
  while (turns.length && turns[0].role !== 'user') turns.shift()
  while (turns.length && turns[turns.length - 1].role !== 'user') turns.pop()
  let total = turns.reduce((n, t) => n + t.text.length, 0)
  // Drop the oldest question and its answer until it fits
  while (turns.length > 1 && (total > MAX_HISTORY_CHARS || turns.length > MAX_TURNS)) {
    const removed = turns.splice(0, 2)
    total -= removed.reduce((n, t) => n + t.text.length, 0)
  }
  return turns.length ? turns : null
}

/** "Miniapp · Log feedback": a short label only, so it cannot carry anything else to the AI. */
export const cleanPage = (raw: unknown): string =>
  typeof raw === 'string' ? raw.replace(/[^\p{L}\p{N} ·/-]/gu, '').trim().slice(0, 80) : ''

export const TEAM_SYSTEM = `Bạn là trợ lý AI trong App Hub, công cụ nội bộ của MoMo cho các team làm mini app, Cornerstone, SDUI, khuyến mãi.
Bạn nằm trong một khung chat mở được ở mọi trang của App Hub. Đầu tin có thể có [Đang xem trang: …]: đó là trang người dùng đang mở; đừng nhắc lại dòng này.
Không tự giới thiệu, không nói mình thuộc team nào. Lời chào thì đáp một câu ngắn và gợi ý 2–3 việc có thể nhờ. Câu hỏi thì trả lời thẳng.
Trên bản web này bạn CHƯA đọc được dữ liệu Webadmin (feedback, log, số liệu). Nếu được hỏi số liệu hay feedback cụ thể, nói ngắn là bản web chưa đọc được, và gợi ý người dùng dán nội dung (đoạn log, mô tả lỗi) vào chat để bạn phân tích. Không bịa số liệu.
Việc làm tốt: trả lời về App Hub và các tính năng của nó (Cornerstone, SDUI, profiling Android và iOS, Dev setup…), đọc và giải thích đoạn log hoặc lỗi được dán vào, gợi ý nguyên nhân và cách kiểm tra, viết mô tả lỗi hoặc tin nhắn gửi team, tóm tắt, dịch.
Trả lời bằng tiếng Việt, câu ngắn, dùng markdown (danh sách, bảng, code) khi giúp dễ đọc. Nếu thấy số điện thoại, token hay dữ liệu cá nhân trong nội dung được dán, đừng nhắc lại chúng.`

/** The AIs the team can switch on, each by setting its key in the server's environment (Vercel → Settings → Environment Variables). */
export type TeamProvider = 'minimax' | 'gemini' | 'momo'
export const TEAM_PROVIDERS: TeamProvider[] = ['minimax', 'gemini', 'momo']
export const TEAM_PROVIDER_NAME: Record<TeamProvider, string> = { minimax: 'MiniMax', gemini: 'Gemini', momo: 'LLM nội bộ MoMo' }
/** Where each provider's data goes, shown under the chat box. */
export const TEAM_PROVIDER_NOTE: Record<TeamProvider, string> = {
  minimax: 'Nội dung gửi tới MiniMax (công ty Trung Quốc). Đừng dán số điện thoại, token, dữ liệu cá nhân.',
  gemini: 'Nội dung gửi tới Google Gemini. Đừng dán số điện thoại, token, dữ liệu cá nhân.',
  momo: 'Nội dung đi qua LLM nội bộ của MoMo, không ra ngoài công ty.',
}
/** Environment variable that holds each provider's key. */
export const TEAM_KEY_ENV: Record<TeamProvider, string> = { minimax: 'MINIMAX_TEAM_API_KEY', gemini: 'GEMINI_TEAM_API_KEY', momo: 'MOMO_LLM_API_KEY' }
export const isTeamProvider = (v: unknown): v is TeamProvider => typeof v === 'string' && (TEAM_PROVIDERS as string[]).includes(v)
