/** A page address for --origin, as a browser sends it in Origin; null unless it is exactly one plain http(s) address. */
export function parseOrigin(text: string): string | null {
  try {
    const url = new URL(text)
    if (!/^https?:$/.test(url.protocol) || url.host.includes('*')) return null
    return url.origin === text.replace(/\/$/, '') ? url.origin : null
  } catch { return null }
}
