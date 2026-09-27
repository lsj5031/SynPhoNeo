import { createElement, useEffect, useState, useSyncExternalStore } from 'react'
import { createStore } from '../../app/createStore'
import { ApiError } from '../../api/client'
import { showToast } from '../../ui/Toast'

/**
 * PRD §7.7 request-failure policy (feature web-states).
 *
 * Three lanes share every failed request:
 * - gateway 503 (NAS busy / queue overflow): SILENT — placeholders stay, the
 *   next scroll settle re-requests the missing pages, never a toast;
 * - 401 (dead gateway session): SILENT here — the inline re-login dialog owns
 *   the flow and re-fires the parked requests after success (PRD §5.1, D4);
 * - everything else (network / 5xx, incl. NAS-unreachable 502 and NAS-timeout
 *   504): the engine auto-retries ONCE, then this failure toast appears.
 */

/** Gateway 503 = NAS busy (queue overflow) — the §7.7 「NAS 忙」 row. */
export function isBusyError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 503
}

/** 401 = session expiry — owned by the inline re-login dialog (§5.1). */
export function isSessionError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 401
}

interface Failure {
  key: string
  retry: () => void
}

const recoveryStore = createStore<{ failure: Failure | null }>({ failure: null })

/**
 * 「加载失败 · 重试」 — top-center, 4s, ONE at a time (VAL-UI-024: a new
 * failure replaces the current toast and resets its timer, never stacks).
 * `retry` re-issues the failed work: the toast's 重试 link re-pulls buckets
 * and refetches the missing viewport pages (the engine's refillViewport).
 */
export function showFailureToast(retry: () => void, key = 'default'): void {
  recoveryStore.setState(() => ({ failure: { key, retry } }))
  showToast({ message: '加载失败', actionLabel: '重试', onAction: retry })
}

/** Clear the persistent recovery action after any successful data request. */
export function clearFailureRecovery(key?: string): void {
  const failure = recoveryStore.getState().failure
  if (failure === null || (key !== undefined && key !== failure.key)) return
  recoveryStore.setState(() => ({ failure: null }))
}

/** Keep a retry available after the transient failure toast has expired. */
export function FailureRecovery() {
  const failure = useSyncExternalStore(recoveryStore.subscribe, () => recoveryStore.getState().failure)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    setVisible(false)
    if (failure === null) return
    const timer = setTimeout(() => setVisible(true), 4_000)
    return () => clearTimeout(timer)
  }, [failure])

  if (!visible || failure === null) return null
  return createElement(
    'div',
    { className: 'failure-recovery', role: 'status' },
    createElement('span', null, '加载失败'),
    createElement('button', { type: 'button', onClick: failure.retry }, '重试'),
  )
}
