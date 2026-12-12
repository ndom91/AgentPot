import { type RefObject, useId, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { type FieldCell, PITCH } from '../lib/field'

/** A small square drawn off-grid, positioned in pixels from the top-left of `col`/`row`'s cell. */
export type Shard = { col: number; row: number; x: number; y: number; size: number; fill: string }

type Props = {
  cells: FieldCell[]
  shards?: Shard[]
  className?: string
}

/**
 * The 40px square grid behind the sign-in, 404 and error pages. Purely decorative.
 * Anything placed over it should snap to grid lines and use a solid `--bg-000` background.
 */
export function GridField({ cells, shards = [], className = 'grid-field' }: Props) {
  const patternId = `grid${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  return (
    <svg className={className} aria-hidden="true" focusable="false">
      <defs>
        <pattern id={patternId} width={PITCH} height={PITCH} patternUnits="userSpaceOnUse">
          <rect x="5" y="5" width="30" height="30" fill="#141619" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${patternId})`} />
      {cells.map((cell) => (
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
const PHONE_QUERY = '(max-width: 767px)'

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
