// Google Identity Services: loads the Sign-In script once and renders Google's own button.
// https://developers.google.com/identity/gsi/web/reference/js-reference

interface GoogleId {
  initialize: (options: { client_id: string, callback: (response: { credential: string }) => void, ux_mode?: 'popup', auto_select?: boolean }) => void
  renderButton: (element: HTMLElement, options: Record<string, string | number>) => void
  disableAutoSelect: () => void
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } }
  }
}

export const GOOGLE_CLIENT_ID: string | undefined = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() || undefined

let loading: Promise<GoogleId> | null = null

export function loadGoogleIdentity(): Promise<GoogleId> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id)
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true
    script.onload = () => window.google?.accounts?.id ? resolve(window.google.accounts.id) : reject(new Error('Google Sign-In không tải được'))
    script.onerror = () => {
      loading = null
      reject(new Error('Không tải được Google Sign-In. Kiểm tra mạng hoặc trình chặn quảng cáo.'))
    }
    document.head.appendChild(script)
  })
  return loading
}
