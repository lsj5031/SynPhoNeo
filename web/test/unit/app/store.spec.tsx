import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import type { Facets } from '../../../src/api/types'

/**
 * App-wide state store skeleton (shell feature). The store module reads a
 * persisted account name from localStorage at import time, so tests re-import
 * it with vi.resetModules() where init behavior matters.
 */

// Keep in sync with src/app/store.ts ACCOUNT_STORAGE_KEY (storage contract).
const ACCOUNT_STORAGE_KEY = 'synphoneo.account'
// Keep in sync with src/features/auth/sessionHint.ts SESSION_HINT_KEY.
const SESSION_HINT_KEY = 'synphoneo.session'

const importStore = () => import('../../../src/app/store')
describe('app store', () => {
  beforeEach(() => {
    vi.resetModules()
    localStorage.clear()
  })

  it('starts with shell defaults', async () => {
    const { appStore } = await importStore()
    const state = appStore.getState()
    expect(state.view).toBe('timeline')
    expect(state.density).toBe(160)
    expect(state.keywordDraft).toBe('')
    expect(state.keyword).toBe('')
    expect(state.totalCount).toBeNull()
    expect(state.accountName).toBeNull()
    expect(state.authenticated).toBe(false)
  })

  it('reads a persisted account name on init', async () => {
    localStorage.setItem(ACCOUNT_STORAGE_KEY, 'SynPhoNeo')
    const { appStore } = await importStore()
    expect(appStore.getState().accountName).toBe('SynPhoNeo')
  })

  it('boots authenticated when the session hint is present (web-login)', async () => {
    localStorage.setItem(SESSION_HINT_KEY, '1')
    const { appStore } = await importStore()
    expect(appStore.getState().authenticated).toBe(true)
  })

  it('switches the view', async () => {
    const { appStore, appActions } = await importStore()
    appActions.setView('folder')
    expect(appStore.getState().view).toBe('folder')
    appActions.setView('timeline')
    expect(appStore.getState().view).toBe('timeline')
  })

  it('boots a remembered type, keeps it across spaces, and clears it on reset/logout', async () => {
    localStorage.setItem('synphoneo.remember.v1', JSON.stringify({ itemType: 'video' }))
    const { appStore, appActions } = await importStore()
    expect(appStore.getState().itemType).toBe('video')
    appActions.setSpace('shared')
    expect(appStore.getState().itemType).toBe('video')
    appActions.clearConditions()
    expect(appStore.getState().itemType).toBeNull()
    appActions.setItemType('photo')
    appActions.signOut()
    expect(appStore.getState().itemType).toBeNull()
    expect(localStorage.getItem('synphoneo.remember.v1')).toBeNull()
  })

  it('cycles density 120 → 160 → 240 → 120', async () => {
    const { appStore, appActions } = await importStore()
    expect(appStore.getState().density).toBe(160)
    appActions.cycleDensity()
    expect(appStore.getState().density).toBe(240)
    appActions.cycleDensity()
    expect(appStore.getState().density).toBe(120)
    appActions.cycleDensity()
    expect(appStore.getState().density).toBe(160)
  })

  it('commits the keyword draft on Enter (trimmed) and clears both', async () => {
    const { appStore, appActions } = await importStore()
    appActions.setKeywordDraft('  synphoneo  ')
    appActions.commitKeyword()
    expect(appStore.getState().keyword).toBe('synphoneo')
    appActions.clearKeyword()
    expect(appStore.getState().keyword).toBe('')
    expect(appStore.getState().keywordDraft).toBe('')
  })

  it('stores the 「约 N 项」 total (nullable)', async () => {
    const { appStore, appActions } = await importStore()
    appActions.setTotalCount(20063)
    expect(appStore.getState().totalCount).toBe(20063)
    appActions.setTotalCount(null)
    expect(appStore.getState().totalCount).toBeNull()
  })

  it('persists the account name and removes it on null', async () => {
    const { appStore, appActions } = await importStore()
    appActions.setAccountName('SynPhoNeo')
    expect(localStorage.getItem(ACCOUNT_STORAGE_KEY)).toBe('SynPhoNeo')
    appActions.setAccountName(null)
    expect(localStorage.getItem(ACCOUNT_STORAGE_KEY)).toBeNull()
    expect(appStore.getState().accountName).toBeNull()
  })

  it('signOut clears session-scoped state but keeps the density preference', async () => {
    const { appStore, appActions } = await importStore()
    appActions.setAccountName('SynPhoNeo')
    appActions.setTotalCount(42)
    appActions.setKeywordDraft('kw')
    appActions.commitKeyword()
    appActions.setView('folder')
    appActions.cycleDensity() // → 240

    appActions.signOut()
    const state = appStore.getState()
    expect(state.accountName).toBeNull()
    expect(state.totalCount).toBeNull()
    expect(state.keyword).toBe('')
    expect(state.keywordDraft).toBe('')
    expect(state.view).toBe('timeline')
    expect(state.density).toBe(240)
  })

  it('signOut dismisses an active failure toast — no stale toast on the login page (VAL-AUTH-025)', async () => {
    // vi.resetModules() re-instantiates the store AND the toast module — both
    // sides of the interaction must come from the SAME fresh registry.
    const [{ appActions }, toast] = await Promise.all([
      importStore(),
      import('../../../src/ui/Toast'),
    ])
    render(<toast.ToastHost />)
    try {
      act(() => {
        toast.showToast({ message: '加载失败' })
      })
      expect(document.querySelector('.toast')).toBeTruthy()
      act(() => {
        appActions.signOut()
      })
      expect(document.querySelector('.toast')).toBeNull()
    } finally {
      cleanup()
      toast.dismissToast()
    }
  })

  describe('authenticated slice (web-login)', () => {
    it('setAuthenticated(true) persists the session hint; setAuthenticated(false) clears it', async () => {
      const { appStore, appActions } = await importStore()
      appActions.setAuthenticated(true)
      expect(appStore.getState().authenticated).toBe(true)
      expect(localStorage.getItem(SESSION_HINT_KEY)).toBe('1')
      appActions.setAuthenticated(false)
      expect(appStore.getState().authenticated).toBe(false)
      expect(localStorage.getItem(SESSION_HINT_KEY)).toBeNull()
    })

    it('signOut also clears the session hint and flips authenticated off', async () => {
      const { appStore, appActions } = await importStore()
      appActions.setAuthenticated(true)
      appActions.signOut()
      expect(appStore.getState().authenticated).toBe(false)
      expect(localStorage.getItem(SESSION_HINT_KEY)).toBeNull()
    })

    it('the hint is not a credential — only the literal flag is stored', async () => {
      const { appActions } = await importStore()
      appActions.setAuthenticated(true)
      expect(localStorage.getItem(SESSION_HINT_KEY)).toBe('1')
      expect(localStorage.length).toBe(1)
    })
  })

  describe('relogin slice (web-session-expiry, PRD §5.1 D4)', () => {
    it('defaults to a closed dialog and epoch 0', async () => {
      const { appStore } = await importStore()
      expect(appStore.getState().reloginOpen).toBe(false)
      expect(appStore.getState().sessionEpoch).toBe(0)
    })

    it('openRelogin/closeRelogin toggle the inline dialog flag without touching the session gate', async () => {
      const { appStore, appActions } = await importStore()
      appActions.setAuthenticated(true)
      appActions.openRelogin()
      expect(appStore.getState().reloginOpen).toBe(true)
      expect(appStore.getState().authenticated).toBe(true) // the main view stays mounted
      appActions.closeRelogin()
      expect(appStore.getState().reloginOpen).toBe(false)
      expect(appStore.getState().authenticated).toBe(true)
    })

    it('bumpSessionEpoch increments monotonically (grid thumb-retry signal)', async () => {
      const { appStore, appActions } = await importStore()
      appActions.bumpSessionEpoch()
      expect(appStore.getState().sessionEpoch).toBe(1)
      appActions.bumpSessionEpoch()
      expect(appStore.getState().sessionEpoch).toBe(2)
    })

    it('signOut closes the dialog (explicit logout path resets the slice too)', async () => {
      const { appStore, appActions } = await importStore()
      appActions.setAuthenticated(true)
      appActions.openRelogin()
      appActions.signOut()
      expect(appStore.getState().reloginOpen).toBe(false)
      expect(appStore.getState().authenticated).toBe(false)
    })
  })

  it('notifies subscribers only when state actually changes', async () => {
    const { appStore, appActions } = await importStore()
    let calls = 0
    const unsubscribe = appStore.subscribe(() => {
      calls += 1
    })
    appActions.setView('timeline') // unchanged
    expect(calls).toBe(0)
    appActions.setView('folder')
    expect(calls).toBe(1)
    unsubscribe()
  })
})

describe('remember-state boot (VAL-EX-001..003/011)', () => {
  beforeEach(() => {
    vi.resetModules()
    localStorage.clear()
  })

  it('boots view/density/filter/folder from the persisted slice', async () => {
    const { REMEMBER_KEY } = await import('../../../src/app/remember')
    localStorage.setItem(
      REMEMBER_KEY,
      JSON.stringify({
        view: 'folder',
        density: 120,
        keyword: 'synphoneo',
        cameraIds: [182],
        dateFrom: 1672531200,
        dateTo: 1704067199,
        folderId: 10331,
        folderViewId: 202306,
        folderViewName: '06',
        folderIncludeSub: false,
        space: 'shared',
      }),
    )
    const { appStore } = await importStore()
    const state = appStore.getState()
    expect(state.view).toBe('folder')
    expect(state.density).toBe(120)
    expect(state.keyword).toBe('synphoneo')
    expect(state.keywordDraft).toBe('synphoneo')
    expect(state.cameraIds).toEqual([182])
    expect(state.dateFrom).toBe(1672531200)
    expect(state.folderId).toBe(10331)
    expect(state.folderViewId).toBe(202306)
    expect(state.folderViewName).toBe('06')
    expect(state.folderIncludeSub).toBe(false)
    // Space always starts 个人 even when the entry claims otherwise.
    expect(state.space).toBe('personal')
  })

  it('signOut clears the remembered entry', async () => {
    const { REMEMBER_KEY } = await import('../../../src/app/remember')
    localStorage.setItem(REMEMBER_KEY, JSON.stringify({ view: 'folder' }))
    const { appActions } = await importStore()
    appActions.signOut()
    expect(localStorage.getItem(REMEMBER_KEY)).toBeNull()
  })
})

describe('facet reconciliation after boot restore (web-session-restore)', () => {
  beforeEach(() => {
    vi.resetModules() // fresh registry → the one-shot guard starts clear
    localStorage.clear()
  })

  /** Recorded personal facets: camera 182/180 exist, no album key (D31). */
  const facets = (overrides: Partial<Facets> = {}): Facets => ({
    person: [],
    camera: [
      { id: 182, name: 'ILCE-7M4' },
      { id: 180, name: 'Canon EOS R6' },
    ],
    lens: [],
    tag: [],
    hasRating: true,
    ...overrides,
  })

  it('drops restored ids missing from the facet lists and keeps the known ones', async () => {
    const { appStore, appActions } = await importStore()
    appActions.setCondition('cameraIds', [182, 999])
    appActions.setCondition('personIds', [7])
    appActions.reconcileFacetConditions(facets())
    expect(appStore.getState().cameraIds).toEqual([182])
    expect(appStore.getState().personIds).toEqual([])
  })

  it('drops a whole dimension whose facet key is absent (D31 album)', async () => {
    const { appStore, appActions } = await importStore()
    appActions.setCondition('albumIds', [9])
    appActions.reconcileFacetConditions(facets())
    expect(appStore.getState().albumIds).toEqual([])
  })

  it('drops an id whose facet key exists but is empty (honest-empty tag facet)', async () => {
    const { appStore, appActions } = await importStore()
    appActions.setCondition('tagIds', [3])
    appActions.reconcileFacetConditions(facets())
    expect(appStore.getState().tagIds).toEqual([])
  })

  it('runs once — a later facet load cannot clear a fresh selection', async () => {
    const { appStore, appActions } = await importStore()
    appActions.reconcileFacetConditions(facets())
    appActions.setCondition('cameraIds', [182])
    // Switching space and back re-fetches facets; the second load must not
    // re-drop a selection the user made during the session.
    appActions.reconcileFacetConditions(facets({ camera: [] }))
    expect(appStore.getState().cameraIds).toEqual([182])
  })

  it('leaves the non-facet conditions (rating/date/folder) alone', async () => {
    const { appStore, appActions } = await importStore()
    appActions.setCondition('ratings', [5])
    appActions.setDateRange(1672531200, 1704067199)
    appActions.setFolderId(10331)
    appActions.reconcileFacetConditions(facets())
    const state = appStore.getState()
    expect(state.ratings).toEqual([5])
    expect(state.dateFrom).toBe(1672531200)
    expect(state.folderId).toBe(10331)
  })
})

it('keeps unchanged reconciled selections and equivalent set updates referentially stable', async () => {
  const { appActions, appStore } = await importStore()
  appActions.signOut()
  appActions.setCondition('cameraIds', [182, 180])
  const before = appStore.getState()
  appActions.setCondition('cameraIds', [180, 182, 180])
  expect(appStore.getState().cameraIds).toBe(before.cameraIds)
  appActions.reconcileFacetConditions({ person: [], camera: [{ id: 182, name: 'a' }, { id: 180, name: 'b' }], lens: [], tag: [], hasRating: true })
  expect(appStore.getState()).toBe(before)
  appActions.clearConditions()
  const cleared = appStore.getState()
  appActions.clearConditions()
  expect(appStore.getState()).toBe(cleared)
})
