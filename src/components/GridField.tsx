import {
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { type FieldCell, type GridRect, PITCH, pickVisitorSpot, VISITOR } from '../lib/field'

/** A small square drawn off-grid, positioned in pixels from the top-left of `col`/`row`'s cell. */
export type Shard = { col: number; row: number; x: number; y: number; size: number; fill: string }

/** Where wandering visitor cells may go. Cells inside `panels` stay empty. */
export type Wander = { cols: number; rows: number; panels: GridRect[] }

type Props = {
  cells: FieldCell[]
  shards?: Shard[]
  /** Let the dim "other visitor" cells fade out and reappear elsewhere. Off under reduced motion. */
  wander?: Wander
  className?: string
}

type Visitor = { id: number; col: number; row: number; leaving: boolean }

// How often one visitor moves, and how long its fade lasts (keep in sync with motion.css).
const MOVE_EVERY = 2200
const FADE = 900

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

function subscribeMotion(change: () => void) {
  const query = window.matchMedia(REDUCED_MOTION)
  query.addEventListener('change', change)
  return () => query.removeEventListener('change', change)
}

function useReducedMotion() {
  return useSyncExternalStore(
    subscribeMotion,
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => true,
  )
}

/**
 * Starts from the visitor cells in `cells` and, every couple of seconds, fades one out and fades a new
 * one in somewhere free. Resets whenever the laid-out cells change (resize, panel height).
 */
function useWanderingVisitors(cells: FieldCell[], wander: Wander | undefined): Visitor[] {
  const reduced = useReducedMotion()
  const start = useMemo(
    () =>
      cells
        .filter((cell) => cell.fill === VISITOR)
        .map((cell, index) => ({ id: index, col: cell.col, row: cell.row, leaving: false })),
    [cells],
  )
  const [visitors, setVisitors] = useState(start)
  const latest = useRef(visitors)
  useLayoutEffect(() => {
    latest.current = visitors
  }, [visitors])
  useEffect(() => setVisitors(start), [start])

  // Callers build `wander` inline; compare by value so re-renders don't restart the timer.
  // (The key is only for comparing: JSON turns the phone panels' Infinity heights into null.)
  const area = wander ? JSON.stringify(wander) : ''
  const bounds = useRef(wander)
  useLayoutEffect(() => {
    bounds.current = wander
  }, [wander])
  useEffect(() => {
    if (reduced || !area || start.length === 0) return
    const fixed = cells.filter((cell) => cell.fill !== VISITOR)
    let nextId = start.length
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const interval = setInterval(() => {
      if (document.hidden) return
      const staying = latest.current.filter((visitor) => !visitor.leaving)
      if (staying.length === 0) return
      const gone = staying[Math.floor(Math.random() * staying.length)]
      if (!bounds.current) return
      // `staying` still includes the cell that's fading out, so the new one visibly lands elsewhere.
      const spot = pickVisitorSpot({ ...bounds.current, fixed, visitors: staying })
      if (!spot) return
      const arriving = { id: nextId++, ...spot, leaving: false }
      setVisitors((current) => [
        ...current.map((visitor) => (visitor.id === gone.id ? { ...visitor, leaving: true } : visitor)),
        arriving,
      ])
      const timer = setTimeout(() => {
        timers.delete(timer)
        setVisitors((current) => current.filter((visitor) => visitor.id !== gone.id))
      }, FADE)
      timers.add(timer)
    }, MOVE_EVERY)
    return () => {
      clearInterval(interval)
      for (const timer of timers) clearTimeout(timer)
    }
  }, [reduced, area, start, cells])

  return visitors
}

/**
 * The 40px square grid behind the sign-in, 404 and error pages. Purely decorative.
 * Anything placed over it should snap to grid lines and use a solid `--bg-000` background.
 */
export function GridField({ cells, shards = [], wander, className = 'grid-field' }: Props) {
  const patternId = `grid${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const visitors = useWanderingVisitors(cells, wander)
  return (
    <svg className={className} aria-hidden="true" focusable="false">
      <defs>
        <pattern id={patternId} width={PITCH} height={PITCH} patternUnits="userSpaceOnUse">
          <rect x="5" y="5" width="30" height="30" fill="#141619" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${patternId})`} />
      {visitors.map((visitor) => (
        <rect
          key={`visitor:${visitor.id}`}
          className={visitor.leaving ? 'grid-visitor grid-visitor-leaving' : 'grid-visitor'}
          x={visitor.col * PITCH + 5}
          y={visitor.row * PITCH + 5}
          width="30"
          height="30"
          fill={VISITOR}
        />
      ))}
      {cells
        .filter((cell) => cell.fill !== VISITOR)
        .map((cell) => (
          <rect
            key={`${cell.col}:${cell.row}`}
            x={cell.col * PITCH + 5}
            y={cell.row * PITCH + 5}
            width="30"
            height="30"
            fill={cell.fill}
          />
        ))}
      {shards.map((shard) => (
        <rect
          key={`${shard.col}:${shard.row}:${shard.x}:${shard.y}`}
          x={shard.col * PITCH + shard.x}
          y={shard.row * PITCH + shard.y}
          width={shard.size}
          height={shard.size}
          fill={shard.fill}
        />
      ))}
    </svg>
  )
}

/** Whole grid cells that fit inside `element`, kept up to date as it resizes. Zero until measured. */
export function useGridSize(element: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ cols: 0, rows: 0 })
  useLayoutEffect(() => {
    const node = element.current
    if (!node) return
    const update = () => {
      const cols = Math.floor(node.clientWidth / PITCH)
      const rows = Math.floor(node.clientHeight / PITCH)
      setSize((old) => (old.cols === cols && old.rows === rows ? old : { cols, rows }))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [element])
  return size
}

/**
 * Grows `panel` to a whole number of grid rows so its bottom edge lands on a grid line,
 * and returns that row count. `body` is the panel's content, measured without the forced height.
 * Pass `enabled = false` to let the panel size itself, e.g. as a phone sheet.
 */
export function useSnappedRows(
  panel: RefObject<HTMLElement | null>,
  body: RefObject<HTMLElement | null>,
  enabled = true,
) {
  const [rows, setRows] = useState(0)
  useLayoutEffect(() => {
    const outer = panel.current
    const inner = body.current
    if (!outer || !inner) return
    if (!enabled) {
      outer.style.height = ''
      return
    }
    const update = () => {
      const styles = window.getComputedStyle(outer)
      const chrome =
        Number.parseFloat(styles.paddingTop) +
        Number.parseFloat(styles.paddingBottom) +
        Number.parseFloat(styles.borderTopWidth) +
        Number.parseFloat(styles.borderBottomWidth)
      const next = Math.ceil((inner.offsetHeight + chrome) / PITCH)
      outer.style.height = `${next * PITCH}px`
      setRows(next)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(inner)
    return () => observer.disconnect()
  }, [panel, body, enabled])
  return rows
}

// Keep in sync with the phone breakpoint in errors.css.
export const PHONE_QUERY = '(max-width: 767px)'

function subscribePhone(change: () => void) {
  const query = window.matchMedia(PHONE_QUERY)
  query.addEventListener('change', change)
  return () => query.removeEventListener('change', change)
}

/** Whether the phone layout applies. Always false during server render. */
export function usePhone() {
  return useSyncExternalStore(
    subscribePhone,
    () => window.matchMedia(PHONE_QUERY).matches,
    () => false,
  )
}
