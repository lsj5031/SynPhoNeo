import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../../src/api/client'
import { dismissToast, ToastHost } from '../../../../src/ui/Toast'
import {
  clearFailureRecovery,
  FailureRecovery,
  isBusyError,
  isSessionError,
  showFailureToast,
} from '../../../../src/features/states/requestStates'

/**
 * PRD §7.7 failure-state policy (web-states): the request-failure toast
 * 「加载失败 · 重试」 — top-center, 4s, ONE at a time (VAL-UI-024) — plus the
 * two silent lanes (gateway 503 busy; 401 owned by the re-login dialog) that
 * must never reach it.
 */
describe('failure classification (PRD §7.7 lanes)', () => {
  it('gateway 503 (NAS busy) is busy → silent placeholder path, no toast', () => {
    expect(isBusyError(new ApiError(503, '当前请求过多，请稍后重试'))).toBe(true)
  })

  it('other network/5xx failures are not busy', () => {
    expect(isBusyError(new ApiError(502, '连不上 NAS'))).toBe(false)
    expect(isBusyError(new ApiError(504, '连接 NAS 超时，请稍后重试'))).toBe(false)
    expect(isBusyError(new ApiError(0, '网络连接失败，请检查网络'))).toBe(false)
    expect(isBusyError(new Error('boom'))).toBe(false)
  })

  it('401 belongs to the inline re-login flow, not the failure toast', () => {
    expect(isSessionError(new ApiError(401, '登录已过期，请重新登录'))).toBe(true)
    expect(isSessionError(new ApiError(502, '连不上 NAS'))).toBe(false)
  })
})

describe('failure toast 「加载失败 · 重试」 (VAL-UI-008)', () => {
  afterEach(() => {
    cleanup()
    dismissToast()
    clearFailureRecovery()
  })

  it('renders the exact §7.7 copy with a working 重试 action', () => {
    const retry = vi.fn()
    render(<ToastHost />)
    act(() => {
      showFailureToast(retry)
    })
    expect(document.querySelector('.toast')?.textContent).toBe('加载失败 · 重试')
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(retry).toHaveBeenCalledTimes(1)
    expect(document.querySelector('.toast')).toBeNull() // dismissed after acting
  })

  it('auto-dismisses after ~4s', () => {
    vi.useFakeTimers()
    try {
      render(<ToastHost />)
      act(() => {
        showFailureToast(() => {})
      })
      act(() => {
        vi.advanceTimersByTime(3999)
      })
      expect(document.querySelector('.toast')).toBeTruthy()
      act(() => {
        vi.advanceTimersByTime(1)
      })
      expect(document.querySelector('.toast')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('one toast at a time — repeated failures replace, never stack (VAL-UI-024)', () => {
    render(<ToastHost />)
    act(() => {
      showFailureToast(() => {})
    })
    act(() => {
      showFailureToast(() => {}) // a second failing request in the same window
    })
    expect(document.querySelectorAll('.toast')).toHaveLength(1)
  })

  it('keeps a retry action after the toast expires and clears it on recovery', () => {
    vi.useFakeTimers()
    try {
      const retry = vi.fn()
      render(
        <>
          <ToastHost />
          <FailureRecovery />
        </>,
      )
      act(() => showFailureToast(retry, 'timeline'))
      act(() => clearFailureRecovery('folder-tree'))
      act(() => {
        vi.advanceTimersByTime(4_000)
      })
      expect(document.querySelector('.toast')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: '重试' }))
      expect(retry).toHaveBeenCalledOnce()

      act(() => clearFailureRecovery('timeline'))
      expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
