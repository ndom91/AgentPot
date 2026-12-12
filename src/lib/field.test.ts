import { describe, expect, it } from 'vitest'
import { DIGIT, LIT, layoutField, pickVisitorSpot, pixelText, VISITOR } from './field'

describe('layoutField', () => {
  // 1440×900: the form panel sits at column 13, row 5.
  const form = { col: 13, row: 5, cols: 10, rows: 12 }
  const cells = layoutField({
    cols: 36,
    rows: 22,
    lit: { col: 12, row: 7 },
    trailLength: 12,
    visitorCount: 7,
    panels: [{ col: 1, row: 1, cols: 5, rows: 1 }, form],
  })

  it('ends the trail in a single lit cell touching the form', () => {
    const lit = cells.filter((cell) => cell.fill === LIT)
    expect(lit).toEqual([{ col: 12, row: 7, fill: LIT }])
  })

  it('draws a 12-cell staircase from the left edge that brightens towards the form', () => {
    const trail = cells.filter((cell) => cell.fill !== LIT && cell.fill !== VISITOR)
    expect(trail).toHaveLength(12)
    expect(trail[0]).toEqual({ col: 0, row: 10, fill: '#1e2024' })
    expect(trail.at(-1)).toEqual({ col: 11, row: 7, fill: '#4a4d53' })
  })

  it('scatters visitors outside the panels', () => {
    const visitors = cells.filter((cell) => cell.fill === VISITOR)
    expect(visitors.length).toBeGreaterThanOrEqual(6)
    for (const cell of visitors) {
      const underForm =
        cell.col >= form.col &&
        cell.col < form.col + form.cols &&
        cell.row >= form.row &&
        cell.row < form.row + form.rows
      expect(underForm).toBe(false)
    }
  })
})

describe('pixelText', () => {
  const key = (cells: { col: number; row: number }[]) => cells.map((cell) => `${cell.col},${cell.row}`)

  it('draws 404 at columns 4–6, 8–10 and 12–14 with the middle of the 0 left empty for the bait', () => {
    const cells = pixelText('404', 4, 3)
    expect(cells.every((cell) => cell.fill === DIGIT)).toBe(true)
    expect(Math.min(...cells.map((c) => c.col))).toBe(4)
    expect(Math.max(...cells.map((c) => c.col))).toBe(14)
    expect(Math.min(...cells.map((c) => c.row))).toBe(3)
    expect(Math.max(...cells.map((c) => c.row))).toBe(7)
    expect(key(cells)).not.toContain('9,5')
    // 4 has 9 lit cells, 0 has 12.
    expect(cells).toHaveLength(9 + 12 + 9)
  })

  it('rejects glyphs it cannot draw', () => {
    expect(() => pixelText('5', 0, 0)).toThrow()
  })
})

describe('layoutField hideLit', () => {
  it('keeps the trail but leaves the lit cell empty', () => {
    const cells = layoutField({
      cols: 30,
      rows: 20,
      lit: { col: 12, row: 8 },
      trailLength: 12,
      visitorCount: 0,
      panels: [],
      hideLit: true,
    })
    expect(cells.some((cell) => cell.fill === LIT)).toBe(false)
    expect(cells).toHaveLength(12)
  })
})

describe('pickVisitorSpot', () => {
  it('stays inside the field and out of panels, fixed cells and other visitors', () => {
    const panel = { col: 0, row: 0, cols: 10, rows: 3 }
    const fixed = [{ col: 5, row: 5 }]
    const visitors = [{ col: 1, row: 8 }]
    for (let i = 0; i < 200; i++) {
      const spot = pickVisitorSpot({ cols: 10, rows: 10, panels: [panel], fixed, visitors })
      if (!spot) continue
      expect(spot.col).toBeGreaterThanOrEqual(0)
      expect(spot.col).toBeLessThan(10)
      expect(spot.row).toBeGreaterThanOrEqual(3)
      expect(spot.row).toBeLessThan(10)
      expect(Math.abs(spot.col - 5) + Math.abs(spot.row - 5)).toBeGreaterThanOrEqual(2)
      expect(Math.max(Math.abs(spot.col - 1), Math.abs(spot.row - 8))).toBeGreaterThanOrEqual(3)
    }
  })

  it('gives up when the field is full', () => {
    const everything = { col: 0, row: 0, cols: 5, rows: 5 }
    expect(pickVisitorSpot({ cols: 5, rows: 5, panels: [everything], fixed: [], visitors: [] })).toBeNull()
  })
})
