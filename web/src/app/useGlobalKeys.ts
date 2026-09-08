import { useEffect, type RefObject } from 'react'
import { closeTopOverlay, hasOpenOverlay } from './overlays'

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  )
}

/**
 * Global keyboard rules (PRD §7.8):
 * - `/` focuses the keyword box — inert while typing inside an input (the
 *   character is typed normally, focus never stolen — VAL-UI-014);
 * - `Esc` closes the top floating layer (VAL-UI-015).
 */
export function useGlobalKeys(keywordRef: RefObject<HTMLInputElement | null>): void {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        closeTopOverlay()
        return
      }
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return
      if (hasOpenOverlay()) return // lightbox/popover open: `/` stays inert
      if (isTypingTarget(event.target)) return
      event.preventDefault()
      keywordRef.current?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [keywordRef])
}
