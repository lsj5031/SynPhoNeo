import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import App from '../../../src/App'

/**
 * Global keyboard rules (PRD §7.8): `/` focuses the keyword box from
 * anywhere (VAL-UI-014) but is inert while typing inside an input; Esc
 * closes the top floating layer and is a no-op with nothing open.
 */
describe('global keys', () => {
  afterEach(() => {
    cleanup()
  })

  it('pressing / anywhere focuses the keyword box', () => {
    render(<App />)
    const box = screen.getByLabelText('关键词搜索') as HTMLInputElement
    expect(document.activeElement).not.toBe(box)
    fireEvent.keyDown(document.body, { key: '/' })
    expect(document.activeElement).toBe(box)
  })

  it('pressing / while typing in an input does not steal focus', () => {
    render(<App />)
    const box = screen.getByLabelText('关键词搜索') as HTMLInputElement
    box.focus()
    const event = new KeyboardEvent('keydown', { key: '/', bubbles: true })
    box.dispatchEvent(event)
    expect(document.activeElement).toBe(box)
    expect(event.defaultPrevented).toBe(false)
  })

  it('Esc with nothing open is a no-op (no error)', () => {
    render(<App />)
    expect(() => fireEvent.keyDown(window, { key: 'Escape' })).not.toThrow()
  })
})
