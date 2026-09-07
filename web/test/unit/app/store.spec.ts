import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * App-wide state store skeleton (shell feature). The store module reads a
 * persisted account name from localStorage at import time, so tests re-import
 * it with vi.resetModules() where init behavior matters.
 */

// Keep in sync with src/app/store.ts ACCOUNT_STORAGE_KEY (storage contract).
const ACCOUNT_STORAGE_KEY = 'synphoneo.account'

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
  })

  it('reads a persisted account name on init', async () => {
    localStorage.setItem(ACCOUNT_STORAGE_KEY, 'synphoneo_test')
    const { appStore } = await importStore()
    expect(appStore.getState().accountName).toBe('synphoneo_test')
  })

  it('switches the view', async () => {
    const { appStore, appActions } = await importStore()
    appActions.setView('folder')
    expect(appStore.getState().view).toBe('folder')
    appActions.setView('timeline')
    expect(appStore.getState().view).toBe('timeline')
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
    appActions.setAccountName('synphoneo_test')
    expect(localStorage.getItem(ACCOUNT_STORAGE_KEY)).toBe('synphoneo_test')
    appActions.setAccountName(null)
    expect(localStorage.getItem(ACCOUNT_STORAGE_KEY)).toBeNull()
    expect(appStore.getState().accountName).toBeNull()
  })

  it('signOut clears session-scoped state but keeps the density preference', async () => {
    const { appStore, appActions } = await importStore()
    appActions.setAccountName('synphoneo_test')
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
