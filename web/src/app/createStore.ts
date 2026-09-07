/**
 * Minimal external store factory (React 19 useSyncExternalStore contract).
 * Hand-rolled on purpose — no state library in this app (architecture §2:
 * hand-rolled components on tokens, no component library).
 */

export interface Store<T extends object> {
  getState(): T
  /** Patch via updater; subscribers notify only when a value actually changes. */
  setState(patch: (prev: T) => Partial<T>): void
  subscribe(listener: () => void): () => void
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial
  const listeners = new Set<() => void>()

  return {
    getState() {
      return state
    },
    setState(patch) {
      const partial = patch(state)
      let changed = false
      for (const key of Object.keys(partial) as (keyof T)[]) {
        if (!Object.is(state[key], partial[key])) {
          changed = true
          break
        }
      }
      if (!changed) return
      state = { ...state, ...partial }
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
