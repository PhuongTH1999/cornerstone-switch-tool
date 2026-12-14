// Provider model names, addresses and retry rules. No imports: the Vercel function (api/team-ai.ts) loads this as is.

/** MiniMax speaks the Claude Messages API at this address (their recommended way). */
export const MINIMAX_BASE_URL = 'https://api.minimax.io/anthropic'
/** MiniMax's model list (OpenAI-style), used to pick the newest model. */
export const MINIMAX_MODELS_URL = 'https://api.minimax.io/v1/models'
/** Used when the model list is not available. */
export const MINIMAX_FALLBACK_MODEL = 'MiniMax-M2.7'

/** Newest plain MiniMax-M<version> from a model list (no preview/flash/other variants); else the fallback. */
export function pickMinimaxModel(ids: string[]): string {
  const version = (id: string) => { const m = /^MiniMax-M(\d+)(?:\.(\d+))?$/.exec(id); return m ? Number(m[1]) * 1000 + Number(m[2] ?? 0) : -1 }
  return ids.filter(id => version(id) >= 0).sort((a, b) => version(b) - version(a))[0] ?? MINIMAX_FALLBACK_MODEL
}

/** Used when the model list gives no better Flash model: Google's alias for its latest Flash. */
export const GEMINI_FALLBACK_MODEL = 'gemini-flash-latest'

/**
 * The Gemini model to chat with, from GET /v1beta/models: the latest-Flash alias when listed, else the newest
 * stable gemini-X.Y-flash that can generateContent (no lite, preview, image or audio variants).
 */
export function pickGeminiModel(models: Array<{ name?: string, supportedGenerationMethods?: string[] }>): string {
  const usable = models.filter(m => m.supportedGenerationMethods?.includes('generateContent')).map(m => (m.name ?? '').replace(/^models\//, ''))
  if (usable.includes(GEMINI_FALLBACK_MODEL)) return GEMINI_FALLBACK_MODEL
  const version = (id: string) => { const m = /^gemini-(\d+)(?:\.(\d+))?-flash$/.exec(id); return m ? Number(m[1]) * 1000 + Number(m[2] ?? 0) : -1 }
  const best = usable.filter(id => version(id) >= 0).sort((a, b) => version(b) - version(a))[0]
  return best ?? GEMINI_FALLBACK_MODEL
}

/** HTTP statuses worth another try a little later: rate limit, server errors, overloaded; 0 = no answer at all. */
export const isPassingError = (status: number | null | undefined): boolean => status === 0 || status === 429 || status === 529 || (!!status && status >= 500 && status < 600)

/** The MoMo internal LLM gateway (OpenAI-style /chat/completions) and its default model. */
export const MOMO_LLM_BASE_URL = 'https://llm-dev.mservice.io/v1'
export const MOMO_LLM_MODEL = 'wedjat/qwen35-35b'
