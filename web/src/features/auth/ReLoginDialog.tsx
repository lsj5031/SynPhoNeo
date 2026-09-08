import { useEffect, useRef } from 'react'
import { notifyReloginSuccess } from '../../api/client'
import { appActions, useAppStore } from '../../app/store'
import { LoginForm } from './LoginForm'
import './ReLoginDialog.css'

/**
 * Inline re-login dialog (PRD §5.1 会话过期 — VAL-AUTH-012/013/014, VAL-UI-010,
 * VAL-LB-017): a mid-session 401 opens this dialog OVER the intact main view —
 * never a redirect, no session teardown. The grid, scroll position, filter
 * chips and an open lightbox all survive behind it; the dialog only collects
 * credentials (account pre-filled, password, OTP when the NAS demands one —
 * a remembered device token answers without it).
 *
 * On success the parked 401'd requests re-issue automatically (client gate)
 * and the session epoch bump lets the grid retry session-failed thumbnails.
 *
 * Modal keyboard rules: Escape is swallowed entirely (no lightbox teardown
 * beneath the dialog), and lightbox-scoped keys (← → i /) are blocked when
 * aimed outside the dialog so the background stays inert while typing works
 * inside the form.
 */
export function ReLoginDialog() {
  const accountName = useAppStore((state) => state.accountName)
  const cardRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      // Escape must never reach the overlay stack: the dialog is not
      // dismissable, and the lightbox behind it must stay mounted.
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      const target = event.target
      if (target instanceof Node && cardRef.current?.contains(target)) return
      // Lightbox/global keys aimed outside the dialog: keep them out.
      if (
        event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight' ||
        event.key === 'i' ||
        event.key === 'I' ||
        event.key === '/'
      ) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    // Capture phase: the guard runs before the window bubble listeners of the
    // lightbox and the global key handler.
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [])

  function handleReauthenticated(account: string): void {
    appActions.setAccountName(account)
    // Release the parked 401'd requests FIRST (they re-fire with the renewed
    // session cookie), then close and let the grid retry broken thumbs.
    notifyReloginSuccess()
    appActions.bumpSessionEpoch()
    appActions.closeRelogin()
  }

  return (
    <div className="relogin-backdrop">
      <div className="relogin-card" ref={cardRef} role="dialog" aria-modal="true" aria-label="登录已过期">
        <LoginForm
          title="登录已过期"
          initialAccount={accountName ?? ''}
          focusOnMount
          onAuthenticated={handleReauthenticated}
        />
      </div>
    </div>
  )
}
