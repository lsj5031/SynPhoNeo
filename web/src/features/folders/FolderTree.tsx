import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { getFolders } from '../../api/client'
import type { FolderNode, Space } from '../../api/types'
import { appActions, useAppStore } from '../../app/store'
import { isBusyError, isSessionError, showFailureToast } from '../states/requestStates'

/** Virtual root parent id for GET /api/folders?parent=0 (PRD §5.4 — the /Photo root). */
const ROOT_PARENT = 0

/**
 * Folder tree (PRD §5.4, VAL-FOLDER-002..005/016): /Photo → year → month.
 * Children load LAZILY — exactly one GET /api/folders?parent=<id> per newly
 * expanded node (VAL-FOLDER-003) into a SESSION cache, so collapsing and
 * re-expanding, switching folders, or collapsing the whole pane never
 * re-requests a cached level (VAL-FOLDER-004: expanding 3 distinct levels =
 * exactly 3 requests). Selection writes the store ONLY — tree picks never
 * apply a timeline filter (VAL-FOLDER-014). The root row is the fixture's
 * /Photo space (parent 0 = the year list) and is not itself selectable.
 */
export function FolderTree() {
  const selectedId = useAppStore((state) => state.folderViewId)
  // Space (VAL-EX-006/008/010): the tree lists the ACTIVE space — a space
  // switch resets the tree state and loads the new space's root, so no
  // personal folder ever renders in 共享 and vice versa. The isolated test
  // account's shared root is honestly empty (the root row stays a leaf).
  const space = useAppStore((state) => state.space)
  /** parentId → children; 0 = the /Photo root listing. Session-scoped cache. */
  const [children, setChildren] = useState<Map<number, FolderNode[]>>(new Map())
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  /** Nodes whose lazy fetch returned [] — leaf, no expander from then on. */
  const [leaves, setLeaves] = useState<Set<number>>(new Set())
  /** Parent id whose fetch is in flight (the expander shows a progress glyph). */
  const [inflight, setInflight] = useState<number | null>(null)

  // Single-flight per parent: React StrictMode double-mounts effects in dev,
  // which would otherwise fire the root fetch twice — one request per level
  // is the VAL-FOLDER-003/004 contract, so a second load of an in-flight
  // parent is a no-op (the first resolves into the cache either way).
  // Which space the tree state below belongs to — a space switch resets
  // everything and loads the new space's root (VAL-EX-008); a re-run with
  // the SAME space (StrictMode remount) must never double-fetch the root
  // (VAL-FOLDER-004: exactly one request per level).
  const treeSpace = useRef<Space | null>(null)
  const inflightParent = useRef<number | null>(null)
  const load = useCallback((parent: number, activeSpace: Space): void => {
    if (inflightParent.current === parent) return
    inflightParent.current = parent
    setInflight(parent)
    getFolders(activeSpace, parent === ROOT_PARENT ? undefined : parent)
      .then((nodes) => {
        // A space switch while this fetch was in flight: the stale space's
        // nodes must never land in the new tree (VAL-EX-008 no-leak).
        if (treeSpace.current !== activeSpace) return
        setChildren((prev) => new Map(prev).set(parent, nodes))
        if (nodes.length === 0) {
          // A node whose children fetch came back empty is a leaf — collapse
          // it (it was never expanded) and drop the expander affordance.
          setLeaves((prev) => new Set(prev).add(parent))
        } else {
          setExpanded((prev) => new Set(prev).add(parent))
        }
      })
      .catch((err: unknown) => {
        // 503 (NAS busy) and 401 (re-login dialog owns it) stay silent —
        // same failure lanes as the timeline grid (§7.7).
        if (isBusyError(err) || isSessionError(err)) return
        showFailureToast(() => load(parent, activeSpace))
      })
      .finally(() => {
        if (inflightParent.current === parent) inflightParent.current = null
        setInflight((prev) => (prev === parent ? null : prev))
      })
  }, [])

  // The /Photo root starts expanded: its fetch IS the "expand root" of
  // VAL-FOLDER-004 (request 1 of 3). A space switch resets the whole tree
  // and loads the new space's root — cached personal levels never render in
  // 共享 (VAL-EX-008).
  useEffect(() => {
    if (treeSpace.current === space) return
    treeSpace.current = space
    inflightParent.current = null
    setChildren(new Map())
    setExpanded(new Set())
    setLeaves(new Set())
    setInflight(null)
    load(ROOT_PARENT, space)
  }, [load, space])

  const toggle = useCallback(
    (node: FolderNode): void => {
      if (expanded.has(node.id)) {
        setExpanded((prev) => {
          const next = new Set(prev)
          next.delete(node.id)
          return next
        })
        return
      }
      if (children.has(node.id)) {
        setExpanded((prev) => new Set(prev).add(node.id))
        return
      }
      load(node.id, space)
    },
    [children, expanded, load, space],
  )

  const select = useCallback((node: FolderNode): void => {
    appActions.setFolderView(node.id, node.name)
  }, [])

  const rootExpanded = expanded.has(ROOT_PARENT)

  /** Recursive render: one level per expanded node (lazy — only expanded
   *  parents render their children, and expanding a sibling never disturbs
   *  the others, VAL-FOLDER-016). */
  const renderLevel = (parentId: number, depth: number): React.ReactNode => {
    const nodes = children.get(parentId) ?? []
    return nodes.map((node) => (
      <Fragment key={node.id}>
        <TreeRow
          node={node}
          depth={depth}
          isExpanded={expanded.has(node.id)}
          isLeaf={leaves.has(node.id)}
          isLoading={inflight === node.id}
          isSelected={selectedId === node.id}
          onToggle={() => toggle(node)}
          onSelect={() => select(node)}
        />
        {expanded.has(node.id) && renderLevel(node.id, depth + 1)}
      </Fragment>
    ))
  }

  return (
    <nav className="folder-tree" aria-label="文件夹">
      <TreeRow
        depth={0}
        name="照片"
        isRoot
        isExpanded={rootExpanded}
        isLoading={inflight === ROOT_PARENT}
        onToggle={() => {
          // The root toggles its own expansion (never re-fetches — its
          // children stay cached for the session, VAL-FOLDER-004).
          if (rootExpanded) {
            setExpanded((prev) => {
              const next = new Set(prev)
              next.delete(ROOT_PARENT)
              return next
            })
          } else {
            setExpanded((prev) => new Set(prev).add(ROOT_PARENT))
          }
        }}
      />
      {rootExpanded && renderLevel(ROOT_PARENT, 1)}
    </nav>
  )
}

interface TreeRowProps {
  node?: FolderNode
  depth: number
  name?: string
  isRoot?: boolean
  isExpanded: boolean
  isLeaf?: boolean
  isLoading?: boolean
  isSelected?: boolean
  onToggle: () => void
  onSelect?: () => void
}

/** One tree row: expander affordance + selectable label (VAL-FOLDER-016). */
function TreeRow({
  node,
  depth,
  name,
  isRoot = false,
  isExpanded,
  isLeaf = false,
  isLoading = false,
  isSelected = false,
  onToggle,
  onSelect,
}: TreeRowProps) {
  const label = isRoot ? (name ?? '照片') : (node?.name ?? '')
  const labelId = isRoot ? 'root' : String(node?.id)
  return (
    <div
      className={`folder-tree-row${isSelected ? ' is-selected' : ''}`}
      style={{ paddingLeft: 8 + depth * 14 }}
    >
      {isLeaf ? (
        <span className="folder-tree-expander is-leaf" aria-hidden="true" />
      ) : (
        <button
          type="button"
          className="folder-tree-expander"
          aria-expanded={isExpanded}
          aria-label={isExpanded ? '折叠' : '展开'}
          onClick={(event) => {
            event.stopPropagation()
            onToggle()
          }}
        >
          {isLoading ? '…' : isExpanded ? '▾' : '▸'}
        </button>
      )}
      {onSelect !== undefined ? (
        <button
          type="button"
          className="folder-tree-label"
          data-folder-id={labelId}
          onClick={onSelect}
        >
          {label}
        </button>
      ) : (
        <span className="folder-tree-label" data-folder-id={labelId}>
          {label}
        </span>
      )}
    </div>
  )
}