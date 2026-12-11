import { describe, expect, it } from 'vitest'
import { LIT, layoutField, VISITOR } from './field'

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
