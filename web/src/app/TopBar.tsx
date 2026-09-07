import { useEffect, useRef, useState, type RefObject } from 'react'
import { ApiError, logout } from '../api/client'
import { pushOverlay } from './overlays'
import { appActions, useAppStore } from './store'
import { showToast } from '../ui/Toast'

/**
 * Fixed 48px top bar (PRD §7.1), left→right: view switch (时间线 / 文件夹),
 * filter chip bar (chips land in M2), then on the right: keyword box 240px,
 * 「约 N 项」, density switch, account menu. The 「个人 | 共享」 space control
 * joins the view switch in M3 (architecture §5.2).
 */

export function TopBar({ keywordRef }: { keywordRef: RefObject<HTMLInputElement | null> }) {
  return (
    <header className="topbar">
      <ViewSwitch />
      {/* Chip bar area — filter chips mount here in M2 (features/filters). */}
      <nav className="chip-bar" aria-label="筛选条件" />
      <div className="topbar-right">
        <KeywordBox keywordRef={keywordRef} />
        <CountSlot />
        <DensitySwitch />
        <AccountMenu />
      </div>
    </header>
  )
}

function ViewSwitch() {
  const view = useAppStore((state) => state.view)
  return (
    <div className="view-switch" role="group" aria-label="视图切换">
      <button
        type="button"
        aria-pressed={view === 'timeline'}
        onClick={() => appActions.setView('timeline')}
      >
        时间线
      </button>
      <button
        type="button"
        aria-pressed={view === 'folder'}
        onClick={() => appActions.setView('folder')}
      >
        文件夹
      </button>
    </div>
  )
}

function KeywordBox({ keywordRef }: { keywordRef: RefObject<HTMLInputElement | null> }) {
  const draft = useAppStore((state) => state.keywordDraft)
  return (
    <input
      ref={keywordRef}
      id="keyword-box"
      className="keyword-box"
      type="text"
      aria-label="关键词搜索"
      placeholder="关键词"
      value={draft}
      onChange={(event) => appActions.setKeywordDraft(event.target.value)}
      onKeyDown={(event) => {
        // 关键词框回车触发 (PRD §7.3).
        if (event.key === 'Enter') appActions.commitKeyword()
      }}
    />
  )
}

function CountSlot() {
  const totalCount = useAppStore((state) => state.totalCount)
  // Unavailable count → slot hidden (§5.5, VAL-UI-005 note).
  if (totalCount === null) return null
  return <span className="count-slot">约 {totalCount} 项</span>
}

function DensitySwitch() {
  const density = useAppStore((state) => state.density)
  return (
    <button
      type="button"
      className="density-switch"
      aria-label="密度切换"
      title="密度切换"
      onClick={() => appActions.cycleDensity()}
    >
      {density}
    </button>
  )
}

function AccountMenu() {
  const accountName = useAppStore((state) => state.accountName)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!open) return
    // Esc path (overlay stack) also returns focus to the trigger (VAL-UI-015).
    const unregister = pushOverlay(() => {
      setOpen(false)
      triggerRef.current?.focus()
    })
    function onPointerDown(event: PointerEvent): void {
      const root = rootRef.current
      if (root !== null && event.target instanceof Node && !root.contains(event.target)) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      unregister()
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open])

  async function handleLogout(): Promise<void> {
    setOpen(false)
    try {
      await logout()
    } catch (error) {
      showToast({
        message: error instanceof ApiError ? error.message : '网络连接失败，请检查网络',
      })
      return
    }
    appActions.signOut()
  }

  return (
    <div className="account-menu" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="account-button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {accountName ?? '账号'}
      </button>
      {open && (
        <div className="account-popover">
          <div className="account-popover-name">{accountName ?? '未登录'}</div>
          <button type="button" onClick={() => void handleLogout()}>
            退出
          </button>
        </div>
      )}
    </div>
  )
}
