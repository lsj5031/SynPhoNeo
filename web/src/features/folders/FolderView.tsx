import { useState } from 'react'
import { useAppStore } from '../../app/store'
import { FolderTree } from './FolderTree'
import { FolderGrid } from './FolderGrid'
import './folderView.css'

/** Left tree width (PRD §7.1: 240px default, collapsible to 0 — VAL-FOLDER-002). */
const DEFAULT_TREE_WIDTH = 240
const TREE_WIDTH_KEY = 'synphoneo.folderTreeWidth'

function readTreeWidth(): number {
  try {
    const raw = localStorage.getItem(TREE_WIDTH_KEY)
    if (raw === null) return DEFAULT_TREE_WIDTH
    const parsed = Number(raw)
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_TREE_WIDTH
  } catch {
    return DEFAULT_TREE_WIDTH
  }
}

/**
 * Folder view (PRD §5.4/§7.1, VAL-FOLDER-001/002/014): the 240px left tree
 * (collapsible to 0 — width persisted in localStorage so a non-default width
 * survives reload) + the folder grid on the right. The tree stays MOUNTED
 * while collapsed so its session cache survives (VAL-FOLDER-004: collapse-all
 * + re-expand must not re-request cached levels).
 */
export function FolderView() {
  const folderViewId = useAppStore((state) => state.folderViewId)
  const [treeWidth, setTreeWidth] = useState<number>(readTreeWidth)

  const updateTreeWidth = (width: number): void => {
    setTreeWidth(width)
    try {
      localStorage.setItem(TREE_WIDTH_KEY, String(width))
    } catch {
      // Storage unavailable — keep the width for this session only.
    }
  }

  return (
    <div className="folder-view">
      <aside
        className={`folder-tree-pane${treeWidth === 0 ? ' is-collapsed' : ''}`}
        style={treeWidth > 0 ? { width: treeWidth } : undefined}
      >
        <div className="folder-tree-head">
          <span>文件夹</span>
          <button
            type="button"
            className="folder-tree-collapse"
            aria-label="折叠文件夹树"
            onClick={() => updateTreeWidth(0)}
          >
            «
          </button>
        </div>
        <FolderTree />
      </aside>
      {treeWidth === 0 && (
        <button
          type="button"
          className="folder-tree-reopen"
          aria-label="展开文件夹树"
          onClick={() => updateTreeWidth(DEFAULT_TREE_WIDTH)}
        >
          »
        </button>
      )}
      <section className="folder-grid-pane">
        {folderViewId === null ? (
          <div className="grid-empty" role="status">
            <p>从左侧选择一个文件夹</p>
          </div>
        ) : (
          <FolderGrid />
        )}
      </section>
    </div>
  )
}