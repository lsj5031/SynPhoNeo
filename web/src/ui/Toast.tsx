import { useSyncExternalStore } from 'react'
import { createStore } from '../app/createStore'
import './Toast.css'

/**
 * Toast infrastructure for PRD §7.7 states. One toast at a time (recorded
 * decision, VAL-UI-024): showing a toast replaces the current one and resets
 * its timer — failures never stack. The failure copy 「加载失败 · 重试」 with
 * a working 重试 action is wired by features/states.
 */

export interface ToastOptions {
  message: string
  actionLabel?: string
  onAction?: () => void
  /** Default 4000ms (§7.7: toast 4s). */
  durationMs?: number
}

interface ToastState {
  toast: ToastOptions | null
}

const store = createStore<ToastState>({ toast: null })
let dismissTimer: ReturnType<typeof setTimeout> | undefined

export function showToast(options: ToastOptions): void {
  if (dismissTimer !== undefined) clearTimeout(dismissTimer)
  store.setState(() => ({ toast: options }))
  dismissTimer = setTimeout(() => {
    dismissTimer = undefined
    store.setState(() => ({ toast: null }))
  }, options.durationMs ?? 4000)
}

export function dismissToast(): void {
  if (dismissTimer !== undefined) {
    clearTimeout(dismissTimer)
    dismissTimer = undefined
  }
  store.setState(() => ({ toast: null }))
}

/** Top-center toast host (§7.7). Render once at the shell level. */
export function ToastHost() {
  const toast = useSyncExternalStore(store.subscribe, () => store.getState().toast)
  if (toast === null) return null
  return (
    <div className="toast" role="status">
      <span className="toast-message">{toast.message}</span>
      {toast.actionLabel !== undefined && (
        <>
          {/* The §7.7 failure toast reads exactly 加载失败 · 重试. */}
          <span className="toast-sep" aria-hidden="true">
            {' · '}
          </span>
          <button
            type="button"
            className="toast-action"
            onClick={() => {
              toast.onAction?.()
              dismissToast()
            }}
          >
            {toast.actionLabel}
          </button>
        </>
      )}
    </div>
  )
}
