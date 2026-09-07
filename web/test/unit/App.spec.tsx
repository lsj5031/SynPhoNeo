import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import App from '../../src/App'

describe('App shell', () => {
  it('renders the shell with the product name', () => {
    render(<App />)
    expect(screen.getByText('SynPhoNeo')).toBeTruthy()
  })
})
