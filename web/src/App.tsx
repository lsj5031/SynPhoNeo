import { useEffect, useRef } from 'react'
import './ui/tokens.css'
import './App.css'
import { setUnauthorizedHandler } from './api/client'
import { LoginPage } from './features/auth/LoginPage'
import { ReLoginDialog } from './features/auth/ReLoginDialog'
import { TimelineGrid } from './features/timeline/TimelineGrid'
import { TopBar } from './app/TopBar'
import { useGlobalKeys } from './app/useGlobalKeys'
import { appActions, useAppStore } from './app/store'
import { ToastHost } from './ui/Toast'

/**
 * App shell (PRD §4/§7, architecture §5.2): unauthenticated sessions render
 * ONLY the login page (VAL-AUTH-001 — no top bar, no grid, zero data
 * requests); after login the fixed 48px top bar, grid area, global `/`/Esc
 * keys and the single-toast host appear. Dark tokens only, no UI library.
 * `.grid-area` stays THE scroll container — the timeline grid mounts into it
 * and resolves it as its own parent node.
 *
 * Session expiry (PRD §5.1, D4): a mid-session 401 opens the INLINE re-login
 * dialog over the intact shell — the grid, scroll position, filters and an
 * open lightbox survive; the failed request re-issues after re-login. No
 * redirect, no silent re-login.
 */
export default function App() {
  const authenticated = useAppStore((state) => state.authenticated)
  const reloginOpen = useAppStore((state) => state.reloginOpen)
  const view = useAppStore((state) => state.view)
  const keywordRef = useRef<HTMLInputElement | null>(null)
  useGlobalKeys(keywordRef)

  useEffect(() => {
    // A mid-session 401 opens the inline re-login dialog (never signOut —
    // that is the explicit 退出 path only, PRD §5.1 会话过期).
    setUnauthorizedHandler(() => appActions.openRelogin())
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
      <main className="grid-area">{view === 'timeline' && <TimelineGrid />}</main>
      <ToastHost />
      {reloginOpen && <ReLoginDialog />}
    </div>
  )
}
