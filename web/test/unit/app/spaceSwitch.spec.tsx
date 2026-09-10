import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Shared-space toggle (PRD §3 P1, architecture §5.2 Shell, VAL-EX-005): the
 * top bar shows a「个人 | 共享」segmented control next to the view switch;
 * the active segment is visually distinct; clicking switches the app space.
 */

vi.resetModules()

const importTopBar = () => import('../../../src/app/TopBar')
const importStore = () => import('../../../src/app/store')

describe('space switch (VAL-EX-005)', () => {
  beforeEach(() => {
    vi.resetModules()
    localStorage.clear()
  })

  afterEach(() => {
    cleanup()
  })

  it('starts in 个人 space', async () => {
    const { appStore } = await importStore()
    expect(appStore.getState().space).toBe('personal')
  })

  it('renders 个人 | 共享 with 个人 active', async () => {
    const { TopBar } = await importTopBar()
    const keywordRef = { current: null }
    render(<TopBar keywordRef={keywordRef} />)
    const personal = screen.getByRole('button', { name: '个人' })
    const shared = screen.getByRole('button', { name: '共享' })
    expect(personal.getAttribute('aria-pressed')).toBe('true')
    expect(shared.getAttribute('aria-pressed')).toBe('false')
  })

  it('clicking 共享 switches the store space', async () => {
    const { TopBar } = await importTopBar()
    const { appStore } = await importStore()
    const keywordRef = { current: null }
    render(<TopBar keywordRef={keywordRef} />)
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: '共享' }))
    })
    expect(appStore.getState().space).toBe('shared')
    expect(screen.getByRole('button', { name: '共享' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: '个人' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('sign-out resets the space to 个人', async () => {
    const { appStore, appActions } = await importStore()
    act(() => {
      appActions.setSpace('shared')
    })
    expect(appStore.getState().space).toBe('shared')
    act(() => {
      appActions.signOut()
    })
    expect(appStore.getState().space).toBe('personal')
  })
})
