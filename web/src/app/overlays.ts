/**
 * Overlay stack behind the global Esc rule (PRD §7.8: Esc 关弹层). Floating
 * layers (filter popovers, account menu, dialogs) register a close handler
 * while open; Esc closes the last-opened one. Esc with an empty stack is a
 * no-op (VAL-UI-015).
 */
type CloseHandler = () => void

const stack: CloseHandler[] = []

/** Register an open overlay; the returned function unregisters it. */
export function pushOverlay(onClose: CloseHandler): () => void {
  stack.push(onClose)
  return () => {
    const index = stack.indexOf(onClose)
    if (index !== -1) stack.splice(index, 1)
  }
}

/** Close the topmost overlay. Returns false when none is open. */
export function closeTopOverlay(): boolean {
  const top = stack[stack.length - 1]
  if (top === undefined) return false
  top()
  return true
}

/**
 * True while any floating layer is open. The `/` keyword shortcut yields to
 * open layers — the lightbox covers the shell and must not have focus yanked
 * into a hidden input (VAL-UI-014 scopes `/` to overlay-closed states).
 */
export function hasOpenOverlay(): boolean {
  return stack.length > 0
}
