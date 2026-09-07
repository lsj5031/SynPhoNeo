import { useEffect, useRef } from 'react'
import './ui/tokens.css'
import './App.css'
import { setUnauthorizedHandler } from './api/client'
import { LoginPage } from './features/auth/LoginPage'
import { TopBar } from './app/TopBar'
import { useGlobalKeys } from './app/useGlobalKeys'
import { appActions, useAppStore } from './app/store'
import { ToastHost } from './ui/Toast'

/**
 * App shell (PRD §4/§7, architecture §5.2): unauthenticated sessions render
 * ONLY the login page (VAL-AUTH-001 — no top bar, no grid, zero data
 * requests); after login the fixed 48px top bar, grid area, global `/`/Esc
 * keys and the single-toast host appear. Dark tokens only, no UI library.
 */
export default function App() {
  const authenticated = useAppStore((state) => state.authenticated)
  const keywordRef = useRef<HTMLInputElement | null>(null)
  useGlobalKeys(keywordRef)

  useEffect(() => {
    // Placeholder hook for the later inline re-login dialog (PRD §5.1 会话过期,
    // D4 — the web-session-expiry feature replaces this body): a mid-session
    // 401 tears the session down and returns to the login page. Never a
    // silent re-login.
    setUnauthorizedHandler(() => appActions.signOut())
    return () => {
      setUnauthorizedHandler(null)
    }
  }, [])

  if (!authenticated) {
    return (
      <>
        <LoginPage />
        <ToastHost />
      </>
    )
  }
  return (
    <div className="app-shell">
      <TopBar keywordRef={keywordRef} />
      <main className="grid-area" />
      <ToastHost />
    </div>
  )
}
