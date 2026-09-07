import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import App from '../../src/App'
import { appActions, appStore } from '../../src/app/store'

/**
 * App shell (PRD §4/§7.1, architecture §5.2): fixed 48px top bar ordered
 * 视图切换 → 筛选芯片条 → 关键词框 → 约 N 项 → 密度切换 → 账号菜单, reserved
 * grid area, account menu with the account name + 退出.
 */

function resetSessionState(): void {
  appActions.setView('timeline')
  appActions.clearKeyword()
  appActions.setTotalCount(null)
  appActions.setAccountName(null)
}

describe('App shell', () => {
  beforeEach(() => {
    resetSessionState()
  })
  afterEach(() => {
    cleanup()
    resetSessionState()
  })

  it('renders the fixed top bar with the view switch and reserved grid area', () => {
    render(<App />)
    expect(document.querySelector('.topbar')).toBeTruthy()
    expect(document.querySelector('.grid-area')).toBeTruthy()
    expect(screen.getByRole('button', { name: '时间线' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '文件夹' })).toBeTruthy()
  })

  it('switching the view moves aria-pressed', () => {
    render(<App />)
    const timeline = screen.getByRole('button', { name: '时间线' })
    const folder = screen.getByRole('button', { name: '文件夹' })
    expect(timeline.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(folder)
    expect(folder.getAttribute('aria-pressed')).toBe('true')
    expect(timeline.getAttribute('aria-pressed')).toBe('false')
    expect(appStore.getState().view).toBe('folder')
  })

  it('orders the top bar children per §7.1', () => {
    appActions.setTotalCount(20000)
    render(<App />)
    const topbar = document.querySelector('.topbar')
    if (!topbar) throw new Error('topbar missing')
    const names = Array.from(topbar.querySelectorAll('*'))
      .filter((el) => el.parentElement === topbar)
      .map((el) => el.className)
    expect(names).toEqual(['view-switch', 'chip-bar', 'topbar-right'])
    const right = topbar.querySelector('.topbar-right')
    if (!right) throw new Error('topbar-right missing')
    const rightNames = Array.from(right.children).map((el) => el.className)
    expect(rightNames).toEqual(['keyword-box', 'count-slot', 'density-switch', 'account-menu'])
  })

  it('keyword box commits the draft on Enter', () => {
    render(<App />)
    const box = screen.getByLabelText('关键词搜索') as HTMLInputElement
    fireEvent.change(box, { target: { value: 'synphoneo' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(appStore.getState().keyword).toBe('synphoneo')
  })

  it('hides 「约 N 项」 while the count is unavailable and formats it once set', () => {
    render(<App />)
    expect(document.querySelector('.count-slot')).toBeNull()
    act(() => {
      appActions.setTotalCount(20063)
    })
    expect(screen.getByText('约 20063 项')).toBeTruthy()
  })

  it('density switch cycles 160 → 240 → 120 → 160 in the label', () => {
    render(<App />)
    const button = screen.getByRole('button', { name: '密度切换' })
    expect(button.textContent).toBe('160')
    fireEvent.click(button)
    expect(button.textContent).toBe('240')
    fireEvent.click(button)
    expect(button.textContent).toBe('120')
    fireEvent.click(button)
    expect(button.textContent).toBe('160')
  })

  describe('account menu', () => {
    it('shows the account name and a 退出 action when opened', () => {
      appActions.setAccountName('synphoneo_test')
      render(<App />)
      fireEvent.click(screen.getByRole('button', { name: 'synphoneo_test' }))
      const popoverName = document.querySelector('.account-popover-name')
      expect(popoverName?.textContent).toBe('synphoneo_test')
      expect(screen.getByRole('button', { name: '退出' })).toBeTruthy()
    })

    it('closes on Escape', () => {
      appActions.setAccountName('synphoneo_test')
      render(<App />)
      fireEvent.click(screen.getByRole('button', { name: 'synphoneo_test' }))
      expect(screen.getByRole('button', { name: '退出' })).toBeTruthy()
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByRole('button', { name: '退出' })).toBeNull()
    })

    it('closes on click-outside', () => {
      appActions.setAccountName('synphoneo_test')
      render(<App />)
      fireEvent.click(screen.getByRole('button', { name: 'synphoneo_test' }))
      expect(screen.getByRole('button', { name: '退出' })).toBeTruthy()
      fireEvent.pointerDown(document.body)
      expect(screen.queryByRole('button', { name: '退出' })).toBeNull()
    })
  })
})
