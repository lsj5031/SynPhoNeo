import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dismissToast, showToast, ToastHost } from '../../../src/ui/Toast'

/**
 * Toast infrastructure (shell feature): exactly ONE top-center toast at a
 * time (recorded decision, VAL-UI-024) — a new failure replaces the current
 * toast and resets its 4s timer instead of stacking.
 */
describe('toast infrastructure', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    cleanup()
    dismissToast()
    vi.useRealTimers()
  })

  it('renders a single toast with message and optional action', () => {
    render(<ToastHost />)
    act(() => {
      showToast({ message: '加载失败', actionLabel: '重试', onAction: () => {} })
    })
    // The §7.7 failure toast reads exactly 加载失败 · 重试 (separator between
    // message and action) with 重试 as the working link.
    expect(document.querySelector('.toast')?.textContent).toBe('加载失败 · 重试')
    expect(screen.getByRole('button', { name: '重试' })).toBeTruthy()
  })

  it('renders a message-only toast without a separator or action', () => {
    render(<ToastHost />)
    act(() => {
      showToast({ message: '网络连接失败，请检查网络' })
    })
    expect(screen.getByText('网络连接失败，请检查网络')).toBeTruthy()
    expect(document.querySelector('.toast-action')).toBeNull()
    expect(document.querySelector('.toast')?.textContent).toBe('网络连接失败，请检查网络')
  })

  it('never stacks: a second toast replaces the first', () => {
    render(<ToastHost />)
    act(() => {
      showToast({ message: 'first' })
    })
    act(() => {
      showToast({ message: 'second' })
    })
    expect(screen.getByText('second')).toBeTruthy()
    expect(screen.queryByText('first')).toBeNull()
    expect(document.querySelectorAll('.toast')).toHaveLength(1)
  })

  it('auto-dismisses after the default 4000ms', () => {
    render(<ToastHost />)
    act(() => {
      showToast({ message: '加载失败' })
    })
    act(() => {
      vi.advanceTimersByTime(3999)
    })
    expect(screen.getByText('加载失败')).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.queryByText('加载失败')).toBeNull()
  })

  it('resets the timer when replaced mid-flight', () => {
    render(<ToastHost />)
    act(() => {
      showToast({ message: 'first' })
    })
    act(() => {
      vi.advanceTimersByTime(3900)
    })
    act(() => {
      showToast({ message: 'second' })
    })
    act(() => {
      vi.advanceTimersByTime(3900)
    })
    expect(screen.getByText('second')).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(screen.queryByText('second')).toBeNull()
  })

  it('runs the action, then dismisses', () => {
    render(<ToastHost />)
    let clicked = 0
    act(() => {
      showToast({ message: '加载失败', actionLabel: '重试', onAction: () => (clicked += 1) })
    })
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(clicked).toBe(1)
    expect(screen.queryByText('加载失败')).toBeNull()
  })

  it('renders nothing when no toast is active', () => {
    render(<ToastHost />)
    expect(document.querySelector('.toast')).toBeNull()
  })
})
