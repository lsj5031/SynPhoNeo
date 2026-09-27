import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../src/App'
import { appActions, appStore } from '../../src/app/store'

/**
 * App shell (PRD §4/§7.1, architecture §5.2): fixed 48px top bar ordered
 * 视图切换 → 筛选芯片条 → 关键词框 → 约 N 项 → 密度切换 → 账号菜单, reserved
 * grid area, account menu with the account name + 退出. Unauthenticated boots
 * render ONLY the login page (web-login, VAL-AUTH-001).
 */

/** Captured by the passthrough client mock below (App registers it on mount). */
let capturedUnauthorized: (() => void) | null = null

vi.mock('../../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api/client')>()
  return {
    ...actual,
    setUnauthorizedHandler(handler: (() => void) | null): void {
      capturedUnauthorized = handler
      actual.setUnauthorizedHandler(handler)
    },
    // The shell now mounts the timeline grid (timeline-grid-core) and the
    // folder tree (folder-view); keep the shell specs hermetic — both have
    // their own specs with engine doubles / folder mocks.
    getBuckets: async () => [],
    getItems: async () => ({ offset: 0, items: [] }),
    getFolders: async () => [],
  }
})

function resetSessionState(): void {
  appActions.signOut()
  appActions.setView('timeline')
  appActions.clearKeyword()
  appActions.setTotalCount(null)
  appActions.setAccountName(null)
  localStorage.clear()
}

/** Shell tests need the authenticated slice on before rendering. */
function renderShell(): ReturnType<typeof render> {
  act(() => appActions.setAuthenticated(true))
  return render(<App />)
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
    renderShell()
    expect(document.querySelector('.topbar')).toBeTruthy()
    expect(document.querySelector('.grid-area')).toBeTruthy()
    // Scope to the view-switch group: the filter chip bar also has a 文件夹
    // dimension button (VAL-FLT-016) — same label, different role group.
    const viewSwitch = within(screen.getByRole('group', { name: '视图切换' }))
    expect(viewSwitch.getByRole('button', { name: '时间线' })).toBeTruthy()
    expect(viewSwitch.getByRole('button', { name: '文件夹' })).toBeTruthy()
  })

  it('switching the view moves aria-pressed', () => {
    renderShell()
    const viewSwitch = within(screen.getByRole('group', { name: '视图切换' }))
    const timeline = viewSwitch.getByRole('button', { name: '时间线' })
    const folder = viewSwitch.getByRole('button', { name: '文件夹' })
    expect(timeline.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(folder)
    expect(folder.getAttribute('aria-pressed')).toBe('true')
    expect(timeline.getAttribute('aria-pressed')).toBe('false')
    expect(appStore.getState().view).toBe('folder')
  })

  it('views mount on first activation and remain mounted on return', () => {
    renderShell()
    // Timeline is the default view: its pane visible, the folder pane hidden
    // but still in the DOM (the folder tree keeps its cache + selection).
    const timelinePane = document.querySelector('.view-pane.timeline-pane') as HTMLElement
    const folderPane = document.querySelector('.view-pane.folder-pane') as HTMLElement
    expect(timelinePane).toBeTruthy()
    expect(folderPane).toBeTruthy()
    expect(timelinePane.classList.contains('is-hidden')).toBe(false)
    expect(folderPane.classList.contains('is-hidden')).toBe(true)
    expect(folderPane.textContent).toBe('') // unvisited view does no browsing work

    // Switch to folder: panes flip — the timeline stays mounted (its scroll
    // and filter state survive the round-trip) and hidden with zero width.
    const viewSwitch = within(screen.getByRole('group', { name: '视图切换' }))
    fireEvent.click(viewSwitch.getByRole('button', { name: '文件夹' }))
    expect(timelinePane.classList.contains('is-hidden')).toBe(true)
    expect(folderPane.classList.contains('is-hidden')).toBe(false)
    expect(folderPane.textContent).toContain('照片')
    const tree = folderPane.querySelector('.folder-tree')
    // The timeline grid stays mounted inside its hidden pane (no re-mount on
    // switch-back → no redundant bucket re-pull, VAL-CROSS-005).
    expect(timelinePane.querySelector('.timeline-content')).toBeTruthy()

    fireEvent.click(viewSwitch.getByRole('button', { name: '时间线' }))
    expect(timelinePane.classList.contains('is-hidden')).toBe(false)
    expect(folderPane.classList.contains('is-hidden')).toBe(true)
    expect(folderPane.querySelector('.folder-tree')).toBe(tree)
  })

  it('orders the top bar children per §7.1', () => {
    renderShell()
    act(() => appActions.setTotalCount(20000))
    const topbar = document.querySelector('.topbar')
    if (!topbar) throw new Error('topbar missing')
    const names = Array.from(topbar.querySelectorAll('*'))
      .filter((el) => el.parentElement === topbar)
      .map((el) => el.className)
    expect(names).toEqual(['view-switch', 'space-switch', 'chip-bar', 'topbar-right'])
    const right = topbar.querySelector('.topbar-right')
    if (!right) throw new Error('topbar-right missing')
    const rightNames = Array.from(right.children).map((el) => el.className)
    expect(rightNames).toEqual(['keyword-box', 'count-slot', 'density-switch', 'account-menu'])
  })

  it('keyword box commits the draft on Enter', () => {
    renderShell()
    const box = screen.getByLabelText('关键词搜索') as HTMLInputElement
    fireEvent.change(box, { target: { value: 'synphoneo' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(appStore.getState().keyword).toBe('synphoneo')
  })

  it('hides 「约 N 项」 while the count is unavailable and formats it once set', () => {
    renderShell()
    expect(document.querySelector('.count-slot')).toBeNull()
    act(() => {
      appActions.setTotalCount(20063)
    })
    expect(screen.getByText('约 20063 项')).toBeTruthy()
  })

  it('density switch uses clear labels and cycles through all three sizes', () => {
    renderShell()
    let button = screen.getByRole('button', { name: '网格密度：标准（160px）' })
    expect(button.textContent).toBe('标准')
    fireEvent.click(button)
    button = screen.getByRole('button', { name: '网格密度：宽松（240px）' })
    expect(button.textContent).toBe('宽松')
    fireEvent.click(button)
    button = screen.getByRole('button', { name: '网格密度：紧凑（120px）' })
    expect(button.textContent).toBe('紧凑')
    fireEvent.click(button)
    expect(screen.getByRole('button', { name: '网格密度：标准（160px）' }).textContent).toBe('标准')
  })

  describe('auth gating (web-login)', () => {
    it('renders ONLY the login page when unauthenticated — no top bar, no grid area (VAL-AUTH-001)', () => {
      render(<App />)
      expect(document.querySelector('.login-card')).toBeTruthy()
      expect(screen.getByLabelText('账号')).toBeTruthy()
      expect(document.querySelector('.topbar')).toBeNull()
      expect(document.querySelector('.grid-area')).toBeNull()
    })

    it('renders the main shell when authenticated (hint path is covered by store + LoginPage specs)', () => {
      renderShell()
      expect(document.querySelector('.topbar')).toBeTruthy()
      expect(document.querySelector('.login-card')).toBeNull()
    })

    it('a mid-session 401 opens the INLINE re-login dialog; the shell stays mounted (VAL-AUTH-012 seam)', () => {
      renderShell()
      expect(document.querySelector('.topbar')).toBeTruthy()
      const handler = capturedUnauthorized
      if (handler === null) throw new Error('App did not register the unauthorized handler')
      act(() => handler())
      // The session is NOT torn down: the main view (top bar + grid area)
      // stays mounted behind the dialog; no redirect to the login page.
      expect(appStore.getState().reloginOpen).toBe(true)
      expect(appStore.getState().authenticated).toBe(true)
      expect(localStorage.getItem('synphoneo.session')).toBe('1')
      expect(document.querySelector('.topbar')).toBeTruthy()
      expect(document.querySelector('.grid-area')).toBeTruthy()
      // No full-page login swap — the login PAGE (wrapper) never renders.
      expect(document.querySelector('.login-page')).toBeNull()
      expect(screen.getByRole('dialog', { name: '登录已过期' })).toBeTruthy()
      // Closing the dialog returns to the untouched shell.
      act(() => appActions.closeRelogin())
      expect(screen.queryByRole('dialog', { name: '登录已过期' })).toBeNull()
      expect(document.querySelector('.topbar')).toBeTruthy()
    })
  })

  describe('account menu', () => {
    it('shows the account name and a 退出 action when opened', () => {
      appActions.setAccountName('SynPhoNeo')
      renderShell()
      fireEvent.click(screen.getByRole('button', { name: 'SynPhoNeo' }))
      const popoverName = document.querySelector('.account-popover-name')
      expect(popoverName?.textContent).toBe('SynPhoNeo')
      expect(screen.getByRole('button', { name: '退出' })).toBeTruthy()
    })

    it('closes on Escape', () => {
      appActions.setAccountName('SynPhoNeo')
      renderShell()
      fireEvent.click(screen.getByRole('button', { name: 'SynPhoNeo' }))
      expect(screen.getByRole('button', { name: '退出' })).toBeTruthy()
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByRole('button', { name: '退出' })).toBeNull()
    })

    it('closes on click-outside', () => {
      appActions.setAccountName('SynPhoNeo')
      renderShell()
      fireEvent.click(screen.getByRole('button', { name: 'SynPhoNeo' }))
      expect(screen.getByRole('button', { name: '退出' })).toBeTruthy()
      fireEvent.pointerDown(document.body)
      expect(screen.queryByRole('button', { name: '退出' })).toBeNull()
    })
  })
})
