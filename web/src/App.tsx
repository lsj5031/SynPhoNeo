import { useEffect, useRef, useState } from 'react'
import './ui/tokens.css'
import './App.css'
import { setUnauthorizedHandler } from './api/client'
import { appActions, appStore, useAppStore } from './app/store'
import { saveRemembered } from './app/remember'
import { ReLoginDialog } from './features/auth/ReLoginDialog'
import { TimelineGrid } from './features/timeline/TimelineGrid'
import { FolderView } from './features/folders/FolderView'
import { TopBar } from './app/TopBar'
import { useGlobalKeys } from './app/useGlobalKeys'
import { LoginPage } from './features/auth/LoginPage'
import { ToastHost } from './ui/Toast'
import { clearFailureRecovery, FailureRecovery } from './features/states/requestStates'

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
 *
 * View switch: each view mounts on first activation and then stays mounted
 * in its own scroll pane — the inactive pane is CSS-hidden,
 * so each view's engine, scroll position and filter state survive a
 * round-trip untouched (no re-mount, no re-pull on switch-back).
 */
export default function App() {
  const authenticated = useAppStore((state) => state.authenticated)
  const reloginOpen = useAppStore((state) => state.reloginOpen)
  const view = useAppStore((state) => state.view)
  const space = useAppStore((state) => state.space)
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

  useEffect(() => {
    clearFailureRecovery()
  }, [authenticated, space])

  useEffect(() => {
    // Remember-state writer (VAL-EX-001..003): every store change persists
    // the slice debounced — reload restores view/filter/density/folder view.
    // Scroll offsets save from the grids (they own the layout math), tree
    // expansion from the tree; space is never persisted (VAL-EX-011).
    let timer: ReturnType<typeof setTimeout> | null = null
    const unsubscribe = appStore.subscribe(() => {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        const s = appStore.getState()
        saveRemembered({
          view: s.view,
          density: s.density,
          keyword: s.keyword,
          albumIds: s.albumIds,
          personIds: s.personIds,
          cameraIds: s.cameraIds,
          lensIds: s.lensIds,
          tagIds: s.tagIds,
          ratings: s.ratings,
          dateFrom: s.dateFrom,
          dateTo: s.dateTo,
          folderId: s.folderId,
          itemType: s.itemType,
          folderViewId: s.folderViewId,
          folderViewName: s.folderViewName,
          folderIncludeSub: s.folderIncludeSub,
        })
      }, 300)
    })
    return () => {
      unsubscribe()
      if (timer !== null) clearTimeout(timer)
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
      <main className="grid-area">
        <div className={`view-pane timeline-pane${view === 'timeline' ? '' : ' is-hidden'}`}>
          {/* key={space} (audit issue 3 regression): a space switch is a NEW
              result set — remounting drops the old space's cells before they
              could ever render under the other space's media URLs. A kept-alive
              grid re-URLs its stale cells mid-toggle (thumb 404 churn). */}
          <RetainedView key={space} active={view === 'timeline'}><TimelineGrid /></RetainedView>
        </div>
        <div className={`view-pane folder-pane${view === 'folder' ? '' : ' is-hidden'}`}>
          <RetainedView key={space} active={view === 'folder'}><FolderView /></RetainedView>
        </div>
      </main>
      <ToastHost />
      <FailureRecovery />
      {reloginOpen && <ReLoginDialog />}
    </div>
  )
}

/** First activation mounts a pane; subsequent switches retain its local state. */
function RetainedView({ active, children }: { active: boolean; children: React.ReactNode }) {
  const [visited, setVisited] = useState(active)
  if (active && !visited) setVisited(true)
  return active || visited ? children : null
}
