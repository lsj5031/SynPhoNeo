import { useRef } from 'react'
import './ui/tokens.css'
import './App.css'
import { TopBar } from './app/TopBar'
import { useGlobalKeys } from './app/useGlobalKeys'
import { ToastHost } from './ui/Toast'

/**
 * App shell (PRD §4/§7, architecture §5.2): fixed 48px top bar, reserved grid
 * area (the sparse virtual grid mounts here in the timeline features), global
 * `/`/Esc keys, single-toast host. Dark tokens only, no UI library.
 */
export default function App() {
  const keywordRef = useRef<HTMLInputElement | null>(null)
  useGlobalKeys(keywordRef)
  return (
    <div className="app-shell">
      <TopBar keywordRef={keywordRef} />
      <main className="grid-area" />
      <ToastHost />
    </div>
  )
}
