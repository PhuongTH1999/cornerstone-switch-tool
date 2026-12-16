import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { setChatOwner } from '../lib/ai/chatMemory'
import { sessionChange } from '../lib/otherTabs'
import { TOKEN_KEY, hubApi, levelRank, readToken, storeToken, type HubUser, type Level, type Session } from '../lib/hubApi'

// Google sign-in for App Hub. Anyone with a Google account can sign in; only people the owner
// added (state 'active') get into the tool. Others see the access-request screens on /login.

interface AuthContextType {
  session: Session | null
  user: HubUser | null
  isLoading: boolean
  /** Signed in AND an active member. */
  isAuthenticated: boolean
  /** Can the user see member management (owner, admin or a module manager)? */
  canManageMembers: boolean
  can: (moduleId: string, level: Level) => boolean
  signInWithGoogle: (credential: string) => Promise<Session>
  refresh: () => Promise<void>
  logout: () => void
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  const logout = useCallback(() => {
    storeToken(null)
    setChatOwner(null)
    setSession(null)
    try { window.google?.accounts.id.disableAutoSelect() } catch { /* Google script not loaded */ }
  }, [])

  const refresh = useCallback(async () => {
    try {
      const next = await hubApi.me()
      setChatOwner(next.identity.email)
      setSession(next)
    } catch (error) {
      // Expired or invalid token: start over. Network errors keep the token for the next try.
      if (axios.isAxiosError(error) && error.response?.status === 401) logout()
      else throw error
    }
  }, [logout])

  useEffect(() => {
    const token = readToken()
    if (!token) {
      setIsLoading(false)
      return
    }
    storeToken(token)
    refresh().catch(() => { /* toast already shown by the HTTP client */ }).finally(() => setIsLoading(false))
  }, [refresh])

  // Signing out in one tab signs out all of them
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.storageArea !== localStorage) return
      const change = sessionChange(event, TOKEN_KEY)
      // What is stored now, not what the event says: a sign-out may have come after it
      if (change === 'renew') storeToken(readToken())
      else if (change === 'reload') window.location.reload()
    }
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  }, [])

  const signInWithGoogle = useCallback(async (credential: string) => {
    const { token, ...next } = await hubApi.signIn(credential)
    storeToken(token)
    setChatOwner(next.identity.email)
    setSession(next)
    return next
  }, [])

  const value = useMemo<AuthContextType>(() => {
    const active = session?.state === 'active'
    const role = session?.user?.hub_role
    return {
      session,
      user: active ? session!.user : null,
      isLoading,
      isAuthenticated: active,
      canManageMembers: active && (role === 'owner' || role === 'admin' || Object.values(session!.access).includes('manage')),
      can: (moduleId, level) => active && levelRank(session!.access[moduleId] ?? 'none') >= levelRank(level),
      signInWithGoogle,
      refresh,
      logout,
    }
  }, [session, isLoading, signInWithGoogle, refresh, logout])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used within AuthProvider')
  return context
}

/** Display name: Google name, else the part of the email before @. */
export const displayName = (user: { name: string | null, email: string } | null | undefined) =>
  user ? user.name || user.email.split('@')[0] : ''
