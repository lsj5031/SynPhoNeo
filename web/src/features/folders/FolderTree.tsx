import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { getFolders } from '../../api/client'
import type { FolderNode, Space } from '../../api/types'
import { appActions, useAppStore } from '../../app/store'
import { loadRemembered, saveRemembered } from '../../app/remember'
import { clearFailureRecovery, isBusyError, isSessionError, showFailureToast } from '../states/requestStates'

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
  const view = useAppStore((state) => state.view)
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden')
  const active = view === 'folder' && visible
  const activeRef = useRef(active)
  activeRef.current = active
  const generation = useRef(0)
  const controllers = useRef(new Map<number, AbortController>())
  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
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
  /** In-flight loads by parent (the restore walk awaits them — one request per level). */
  const pendingLoads = useRef(new Map<number, Promise<void>>())
  /** Read mirror of the children cache (the async restore walk reads it). */
  const childrenRef = useRef(new Map<number, FolderNode[]>())
  /** childId → parentId (selection-chain persistence for EX-002 restore). */
  const parentOf = useRef(new Map<number, number>())
  const load = useCallback((parent: number, activeSpace: Space): Promise<void> => {
    if (!activeRef.current || childrenRef.current.has(parent)) return Promise.resolve()
    const requestGeneration = generation.current
    const recoveryKey = `folder-tree:${activeSpace}:${parent}`
    const inFlight = pendingLoads.current.get(parent)
    if (inFlight !== undefined) return inFlight
    if (inflightParent.current === parent) return Promise.resolve()
    inflightParent.current = parent
    setInflight(parent)
    const controller = new AbortController()
    controllers.current.set(parent, controller)
    const done = getFolders(activeSpace, parent === ROOT_PARENT ? undefined : parent, controller.signal)
      .then((nodes) => {
        // A space switch while this fetch was in flight: the stale space's
        // nodes must never land in the new tree (VAL-EX-008 no-leak).
        if (treeSpace.current !== activeSpace || generation.current !== requestGeneration || controller.signal.aborted) return
        clearFailureRecovery(recoveryKey)
        setChildren((prev) => {
          const next = new Map(prev).set(parent, nodes)
          childrenRef.current = next
          return next
        })
        for (const node of nodes) parentOf.current.set(node.id, parent)
        if (nodes.length === 0) {
          // A node whose children fetch came back empty is a leaf — collapse
          // it (it was never expanded) and drop the expander affordance.
          setLeaves((prev) => new Set(prev).add(parent))
        } else {
          setExpanded((prev) => new Set(prev).add(parent))
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || generation.current !== requestGeneration) return
        // 503 (NAS busy) and 401 (re-login dialog owns it) stay silent —
        // same failure lanes as the timeline grid (§7.7).
        if (isBusyError(err) || isSessionError(err)) return
        showFailureToast(() => load(parent, activeSpace), recoveryKey)
      })
      .finally(() => {
        if (pendingLoads.current.get(parent) !== done) return
        pendingLoads.current.delete(parent)
        controllers.current.delete(parent)
        if (inflightParent.current === parent) inflightParent.current = null
        setInflight((prev) => (prev === parent ? null : prev))
      })
    pendingLoads.current.set(parent, done)
    return done
  }, [])

  // The /Photo root starts expanded: its fetch IS the "expand root" of
  // VAL-FOLDER-004 (request 1 of 3). A space switch resets the whole tree
  // and loads the new space's root — cached personal levels never render in
  // 共享 (VAL-EX-008).
  useEffect(() => {
    if (active) {
      if (treeSpace.current === space && !childrenRef.current.has(ROOT_PARENT)) void load(ROOT_PARENT, space)
      return
    }
    generation.current++
    for (const controller of controllers.current.values()) controller.abort()
    controllers.current.clear()
    pendingLoads.current.clear()
    inflightParent.current = null
    setInflight(null)
    restoreDone.current = false
  }, [active, load, space])

  useEffect(() => () => {
    generation.current++
    for (const controller of controllers.current.values()) controller.abort()
    controllers.current.clear()
    pendingLoads.current.clear()
    inflightParent.current = null
    restoreDone.current = false
  }, [])

  useEffect(() => {
    if (treeSpace.current === space) return
    generation.current++
    for (const controller of controllers.current.values()) controller.abort()
    controllers.current.clear()
    treeSpace.current = space
    inflightParent.current = null
    pendingLoads.current.clear()
    childrenRef.current = new Map()
    parentOf.current = new Map()
    restoreDone.current = false
    setChildren(new Map())
    setExpanded(new Set())
    setLeaves(new Set())
    setInflight(null)
    void load(ROOT_PARENT, space)
  }, [load, space])

  // Selection-path restore (VAL-EX-002): once the root level lands, walk the
  // persisted ancestor chain root→selected, expanding + loading each level
  // (one request per level — the walk awaits load(), which single-flights).
  // Runs once per space; a space switch resets it with the tree above.
  const restoreDone = useRef(false)
  useEffect(() => {
    if (!active || restoreDone.current || space !== 'personal') return
    if (!childrenRef.current.has(ROOT_PARENT)) return
    restoreDone.current = true
    const path = loadRemembered()?.folderPath ?? []
    if (path.length === 0) return
    const restoreGeneration = generation.current
    void (async () => {
      for (const id of path) {
        if (!activeRef.current || restoreGeneration !== generation.current || treeSpace.current !== 'personal') return
        setExpanded((prev) => new Set(prev).add(id))
        await load(id, 'personal')
        let found = false
        for (const nodes of childrenRef.current.values()) {
          if (nodes.some((node) => node.id === id)) {
            found = true
            break
          }
        }
        if (!found) return
      }
    })()
  })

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
    // Persist the ancestor chain root→selected for EX-002 restore: walk the
    // parent links captured as levels loaded (the selected row is rendered,
    // so its chain is fully linked).
    const chain: number[] = [node.id]
    let cursor = parentOf.current.get(node.id)
    while (cursor !== undefined && cursor !== ROOT_PARENT) {
      chain.unshift(cursor)
      cursor = parentOf.current.get(cursor)
    }
    saveRemembered({ folderPath: chain })
  }, [])

  const rootExpanded = expanded.has(ROOT_PARENT)

  // Persist expansion on toggle (EX-002 best-effort); the mount run is
  // skipped so boot never wipes the persisted set before restore reads it.
  const firstExpandedRun = useRef(true)
  useEffect(() => {
    if (firstExpandedRun.current) {
      firstExpandedRun.current = false
      return
    }
    saveRemembered({ folderExpanded: [...expanded] })
  }, [expanded])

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
