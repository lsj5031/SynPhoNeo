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

/**
 * 「加载失败 · 重试」 — top-center, 4s, ONE at a time (VAL-UI-024: a new
 * failure replaces the current toast and resets its timer, never stacks).
 * `retry` re-issues the failed work: the toast's 重试 link re-pulls buckets
 * and refetches the missing viewport pages (the engine's refillViewport).
 */
export function showFailureToast(retry: () => void): void {
  showToast({ message: '加载失败', actionLabel: '重试', onAction: retry })
}
