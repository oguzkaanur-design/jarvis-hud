import { useCallback, useEffect, useRef, useState } from 'react'
import type { AuthUser } from '../shared/types'
import { getSupabase, sessionUser } from './supabase'
import { clearNotesCache } from './useNotes'

const USER_KEY = 'murekkep.user.v1'

/**
 * The signed-in account is mirrored locally. Without it an offline launch has
 * no way to know who you are and would show the login screen, even though the
 * notes themselves are already cached on the device.
 */
export function rememberUser(user: AuthUser | null): void {
  try {
    if (user) window.localStorage.setItem(USER_KEY, JSON.stringify(user))
    else window.localStorage.removeItem(USER_KEY)
  } catch {
    // Storage can be unavailable; the Supabase session still carries the user.
  }
}

function cachedUser(): AuthUser | null {
  try {
    const raw = window.localStorage.getItem(USER_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AuthUser>
    if (
      typeof parsed.id === 'string' &&
      typeof parsed.email === 'string' &&
      typeof parsed.name === 'string'
    )
      return { id: parsed.id, email: parsed.email, name: parsed.name }
  } catch {
    // A broken cache simply means a normal online start.
  }
  return null
}

/** Supabase answers in English; the sign-in screen speaks Turkish. */
function authMessage(message: string): string {
  const text = message.toLowerCase()
  if (text.includes('invalid login credentials'))
    return 'E-posta veya şifre yanlış.'
  if (text.includes('email not confirmed'))
    return 'E-postanı onaylaman gerekiyor: gelen kutundaki bağlantıya tıkla.'
  if (text.includes('user already registered'))
    return 'Bu e-postayla bir hesap var; giriş yapmayı dene.'
  if (text.includes('password should be at least'))
    return 'Şifre en az 6 karakter olmalı.'
  if (text.includes('unable to validate email') || text.includes('invalid email'))
    return 'Geçerli bir e-posta adresi gir.'
  if (text.includes('rate limit') || text.includes('too many'))
    return 'Çok fazla deneme oldu; biraz sonra tekrar dene.'
  return message
}

export function useSession() {
  const boot = useRef<AuthUser | null>(null)
  const started = useRef(false)
  if (!started.current) {
    boot.current = cachedUser()
    started.current = true
  }

  const [user, setUser] = useState<AuthUser | null>(boot.current)
  const [loading, setLoading] = useState(boot.current === null)
  const [offline, setOffline] = useState(
    typeof navigator !== 'undefined' && navigator.onLine === false,
  )

  const adopt = useCallback((next: AuthUser | null) => {
    rememberUser(next)
    setUser(next)
  }, [])

  const refresh = useCallback(async () => {
    try {
      const next = await sessionUser()
      adopt(next)
      setOffline(false)
    } catch {
      // A network failure must not sign the user out of the cached account.
      setOffline(true)
    } finally {
      setLoading(false)
    }
  }, [adopt])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Supabase keeps the session in storage and refreshes it on its own; this
  // listener only mirrors the result into React state.
  useEffect(() => {
    let live = true
    let stop = () => {}
    void getSupabase().then((client) => {
      if (!live) return
      const { data } = client.auth.onAuthStateChange((_event, session) => {
        if (!session) {
          clearNotesCache()
          adopt(null)
          setLoading(false)
          return
        }
        void sessionUser().then((next) => {
          if (live && next) adopt(next)
        })
      })
      stop = () => data.subscription.unsubscribe()
    })
    return () => {
      live = false
      stop()
    }
  }, [adopt])

  useEffect(() => {
    const online = () => {
      setOffline(false)
      void refresh()
    }
    const gone = () => setOffline(true)
    window.addEventListener('online', online)
    window.addEventListener('offline', gone)
    return () => {
      window.removeEventListener('online', online)
      window.removeEventListener('offline', gone)
    }
  }, [refresh])

  /** Reads the session back once Supabase has accepted the credentials. */
  const adoptSession = useCallback(async () => {
    const next = await sessionUser()
    if (!next) throw new Error('Oturum açılamadı; tekrar dene.')
    adopt(next)
    setLoading(false)
  }, [adopt])

  /** The app's own e-mail and password account. */
  const signInWithPassword = useCallback(
    async (email: string, password: string) => {
      const client = await getSupabase()
      const { error } = await client.auth.signInWithPassword({
        email: email.trim(),
        password,
      })
      if (error) throw new Error(authMessage(error.message))
      await adoptSession()
    },
    [adoptSession],
  )

  /** False means Supabase sent a confirmation mail before any session. */
  const signUpWithPassword = useCallback(
    async (email: string, password: string) => {
      const client = await getSupabase()
      const { data, error } = await client.auth.signUp({
        email: email.trim(),
        password,
      })
      if (error) throw new Error(authMessage(error.message))
      if (!data.session) return false
      await adoptSession()
      return true
    },
    [adoptSession],
  )

  const signOut = useCallback(async () => {
    try {
      const client = await getSupabase()
      await client.auth.signOut()
    } catch {
      // The local session ends even if the request could not be delivered.
    }
    clearNotesCache()
    adopt(null)
  }, [adopt])

  return {
    user,
    loading,
    offline,
    refresh,
    signInWithPassword,
    signUpWithPassword,
    signOut,
  }
}
