import { useSyncExternalStore } from 'react'
import { createStore } from './createStore'
import { clearSessionHint, readSessionHint, writeSessionHint } from '../features/auth/sessionHint'

/**
 * App-wide state store skeleton (architecture §5.2). Slices grow per feature;
 * session-scoped state resets on sign-out. The account name is the one piece
 * persisted to localStorage: the gateway has no whoami endpoint, so the login
 * flow reports it once (via setAccountName) and reloads restore it from here.
 * Not a credential — the gateway session cookie stays the only credential.
 */

export type View = 'timeline' | 'folder'
export type Density = 120 | 160 | 240

/** Grid cell size in px (PRD §7.1: 密度切换 120/160/240, default 160). */
export const DENSITY_VALUES: readonly Density[] = [120, 160, 240]

const ACCOUNT_STORAGE_KEY = 'synphoneo.account'

export interface AppState {
  view: View
  density: Density
  /** Live input value of the keyword box. */
  keywordDraft: string
  /** Committed keyword (Enter, PRD §7.3) — non-empty means keyword mode (D3). */
  keyword: string
  /** Total for 「约 N 项」; null = unavailable (slot hidden, §5.5). */
  totalCount: number | null
  accountName: string | null
  /**
   * Session gate (web-login): false renders the login page ONLY (no top bar,
   * no data requests — VAL-AUTH-001). Booted from the non-credential session
   * hint; a live HttpOnly cookie + any API call confirm or 401-flip it.
   */
  authenticated: boolean
}

function readAccountName(): string | null {
  try {
    return localStorage.getItem(ACCOUNT_STORAGE_KEY)
  } catch {
    return null
  }
}

const store = createStore<AppState>({
  view: 'timeline',
  density: 160,
  keywordDraft: '',
  keyword: '',
  totalCount: null,
  accountName: readAccountName(),
  authenticated: readSessionHint(),
})

/** Selector hook for components. Selectors must return primitives/stable refs. */
export function useAppStore<S>(selector: (state: AppState) => S): S {
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()))
}

export const appStore = store

export const appActions = {
  setView(view: View): void {
    store.setState(() => ({ view }))
  },
  cycleDensity(): void {
    store.setState((prev) => {
      const index = DENSITY_VALUES.indexOf(prev.density)
      const next = DENSITY_VALUES[(index + 1) % DENSITY_VALUES.length]
      return { density: next }
    })
  },
  setKeywordDraft(keywordDraft: string): void {
    store.setState(() => ({ keywordDraft }))
  },
  commitKeyword(): void {
    store.setState((prev) => ({ keyword: prev.keywordDraft.trim() }))
  },
  clearKeyword(): void {
    store.setState(() => ({ keywordDraft: '', keyword: '' }))
  },
  setTotalCount(totalCount: number | null): void {
    store.setState(() => ({ totalCount }))
  },
  setAccountName(accountName: string | null): void {
    try {
      if (accountName === null) localStorage.removeItem(ACCOUNT_STORAGE_KEY)
      else localStorage.setItem(ACCOUNT_STORAGE_KEY, accountName)
    } catch {
      // Storage unavailable — keep the name in memory only.
    }
    store.setState(() => ({ accountName }))
  },
  /**
   * Session gate (web-login). true = a login succeeded (hint written so a
   * reload boots the main view); false = no session — the login page renders.
   * Every false transition clears the hint so a stale flag never lingers.
   */
  setAuthenticated(authenticated: boolean): void {
    if (authenticated) writeSessionHint()
    else clearSessionHint()
    store.setState(() => ({ authenticated }))
  },
  /** Tear down session-scoped state after POST /api/logout (or a 401 hook). */
  signOut(): void {
    appActions.setAccountName(null)
    appActions.setAuthenticated(false)
    store.setState(() => ({
      keywordDraft: '',
      keyword: '',
      totalCount: null,
      view: 'timeline',
    }))
  },
}
