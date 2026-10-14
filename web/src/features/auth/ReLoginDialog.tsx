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
  const cardRef = useRef<HTMLDialogElement | null>(null)
  const triggerRef = useRef(document.activeElement)

  useEffect(() => {
    const dialog = cardRef.current!
    const trigger = triggerRef.current
    if (dialog.showModal) dialog.showModal()
    else dialog.open = true
    dialog.querySelector<HTMLInputElement>(accountName ? 'input[type="password"]' : 'input')?.focus()
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Tab') {
        const controls = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select, a[href]')].filter(element => element.getClientRects().length > 0)
        const target = event.shiftKey ? controls.at(-1) : controls[0]
        const boundary = event.shiftKey ? controls[0] : controls.at(-1)
        if (target && document.activeElement === boundary) { event.preventDefault(); target.focus() }
        return
      }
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
      dialog.close?.()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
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
    <dialog className="relogin-backdrop" ref={cardRef} aria-modal="true" aria-label="登录已过期" onCancel={event => event.preventDefault()}>
      <div className="relogin-card">
        <LoginForm
          title="登录已过期"
          initialAccount={accountName ?? ''}
          onAuthenticated={handleReauthenticated}
        />
      </div>
    </dialog>
  )
}
