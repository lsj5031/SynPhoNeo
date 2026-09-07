import './ui/tokens.css'

/**
 * App shell skeleton (M0 scaffold). Top bar, timeline, filters, axis and
 * lightbox land in M1/M2 under src/features/* (architecture.md §2/§5).
 */
export default function App() {
  return (
    <div className="app-shell">
      <header className="topbar">SynPhoNeo</header>
      <main />
    </div>
  )
}
