/** Who a session token is for; '' when it does not say. */
function ownerOf(token: string | null): string {
  try {
    const body = JSON.parse(atob(token!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { email?: unknown, sub?: unknown }
    return String(body.email ?? body.sub ?? '')
  } catch { return '' }
}

/**
 * Another tab changed this browser's storage. reload: it signed out, or someone else signed in, so nothing here may stay.
 * renew: a new token for the same person, so the work in this tab goes on.
 */
export function sessionChange(event: Pick<StorageEvent, 'key' | 'oldValue' | 'newValue'>, tokenKey: string): 'reload' | 'renew' | null {
  if (event.key === null) return 'reload'
  if (event.key !== tokenKey || event.oldValue === event.newValue) return null
  const owner = ownerOf(event.newValue)
  return owner && owner === ownerOf(event.oldValue) ? 'renew' : 'reload'
}
