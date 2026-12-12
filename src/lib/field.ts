export const PITCH = 40

export type GridRect = { col: number; row: number; cols: number; rows: number }
export type FieldCell = { col: number; row: number; fill: string }

const TRAIL_FROM = [0x1e, 0x20, 0x24]
const TRAIL_TO = [0x4a, 0x4d, 0x53]
export const LIT = '#ffd23f'
export const VISITOR = '#25282c'
export const DIGIT = '#4a4d53'

function mix(t: number) {
  return `#${TRAIL_FROM.map((from, i) =>
    Math.round(from + (TRAIL_TO[i] - from) * t)
      .toString(16)
      .padStart(2, '0'),
  ).join('')}`
}

function inside(rect: GridRect, col: number, row: number) {
  return col >= rect.col && col < rect.col + rect.cols && row >= rect.row && row < rect.row + rect.rows
}

// Small deterministic PRNG so the scattered cells stay put across renders and resizes.
function random(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Lays out the decorative cells of the sign-in background.
 * `cols`/`rows` count whole cells in the viewport; `panels` are areas no cell may sit under.
 * The trail is a staircase that climbs one row every three columns and ends in the lit cell at `lit`.
 */
export function layoutField(options: {
  cols: number
  rows: number
  lit: { col: number; row: number }
  trailLength: number
  visitorCount: number
  visitorRows?: number
  panels: GridRect[]
  /** Leave the lit cell empty, e.g. when something else is drawn in its place. */
  hideLit?: boolean
}): FieldCell[] {
  const { cols, rows, lit, trailLength, visitorCount, panels } = options
  const visitorRows = Math.min(rows, options.visitorRows ?? rows)
  const free = (col: number, row: number) =>
    col >= 0 && row >= 0 && col < cols && row < rows && !panels.some((panel) => inside(panel, col, row))

  const cells: FieldCell[] = []
  const length = Math.min(trailLength, lit.col)
  for (let distance = length; distance >= 1; distance -= 1) {
    const col = lit.col - distance
    const row = lit.row + Math.floor((distance - 1) / 3)
    const t = length === 1 ? 1 : (length - distance) / (length - 1)
    if (free(col, row)) cells.push({ col, row, fill: mix(t) })
  }
  if (!options.hideLit && free(lit.col, lit.row)) cells.push({ col: lit.col, row: lit.row, fill: LIT })

  const taken = (col: number, row: number) =>
    cells.some((cell) => Math.abs(cell.col - col) + Math.abs(cell.row - row) < 2)
  const next = random(0x5eed)
  const spacing = Math.max(3, Math.floor(Math.sqrt((cols * visitorRows) / Math.max(1, visitorCount)) * 0.6))
  const visitors: FieldCell[] = []
  for (let attempt = 0; attempt < 400 && visitors.length < visitorCount; attempt += 1) {
    const col = Math.floor(next() * cols)
    const row = Math.floor(next() * visitorRows)
    if (!free(col, row) || taken(col, row)) continue
    if (visitors.some((cell) => Math.max(Math.abs(cell.col - col), Math.abs(cell.row - row)) < spacing)) continue
    visitors.push({ col, row, fill: VISITOR })
  }
  return [...visitors, ...cells]
}

// 3 × 5 pixel glyphs, one string per row, "1" = lit cell.
const GLYPHS: Record<string, string[]> = {
  '0': ['111', '101', '101', '101', '111'],
  '4': ['101', '101', '111', '001', '001'],
}

/** Draws `text` in the 3 × 5 cell font, one empty column between glyphs, starting at `col`/`row`. */
export function pixelText(text: string, col: number, row: number, fill = DIGIT): FieldCell[] {
  const cells: FieldCell[] = []
  Array.from(text).forEach((char, index) => {
    const glyph = GLYPHS[char]
    if (!glyph) throw new Error(`No pixel glyph for "${char}"`)
    glyph.forEach((line, y) => {
      Array.from(line).forEach((bit, x) => {
        if (bit === '1') cells.push({ col: col + index * 4 + x, row: row + y, fill })
      })
    })
  })
  return cells
}

/**
 * Picks a random empty cell for a wandering visitor: inside the field, outside every panel,
 * not touching a fixed cell (trail, digits, lit) and at least `spacing` cells from other visitors.
 * Returns null if nothing suitable turns up after a bounded number of tries.
 */
export function pickVisitorSpot(options: {
  cols: number
  rows: number
  panels: GridRect[]
  fixed: { col: number; row: number }[]
  visitors: { col: number; row: number }[]
  spacing?: number
  random?: () => number
}): { col: number; row: number } | null {
  const { cols, rows, panels, fixed, visitors, spacing = 3, random: next = Math.random } = options
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const col = Math.floor(next() * cols)
    const row = Math.floor(next() * rows)
    if (panels.some((panel) => inside(panel, col, row))) continue
    if (fixed.some((cell) => Math.abs(cell.col - col) + Math.abs(cell.row - row) < 2)) continue
    if (visitors.some((cell) => Math.max(Math.abs(cell.col - col), Math.abs(cell.row - row)) < spacing)) continue
    return { col, row }
  }
  return null
}
