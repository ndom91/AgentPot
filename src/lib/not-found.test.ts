import { describe, expect, it } from 'vitest'
import { DEFAULT_MISSING, describeMissing } from './not-found'

describe('describeMissing', () => {
  it('uses the generic message for unknown paths', () => {
    expect(describeMissing('/nope', 7)).toEqual({ path: '/nope', id: undefined, message: DEFAULT_MISSING })
  })

  it('names a purged session and the retention window', () => {
    expect(describeMissing('/sessions/72a93945', 7)).toEqual({
      path: '/sessions/72a93945',
      id: '72a93945',
      message: "Session 72a93945 isn't stored any more. Retention keeps 7 days.",
    })
  })

  it('names a purged event, singular day, and omits retention when unknown', () => {
    expect(describeMissing('/events/abc/', 1).message).toBe("Event abc isn't stored any more. Retention keeps 1 day.")
    expect(describeMissing('/events/abc').message).toBe("Event abc isn't stored any more.")
  })

  it('cuts the path at 80 characters', () => {
    const { path } = describeMissing(`/${'a'.repeat(200)}`)
    expect(path).toHaveLength(80)
    expect(path.endsWith('…')).toBe(true)
  })

  it('decodes the ID, tolerates bad encoding and shortens what it shows', () => {
    expect(describeMissing('/sessions/a%20b').id).toBe('a b')
    expect(describeMissing('/sessions/%E0%A4%A').id).toBe('%E0%A4%A')
    expect(describeMissing(`/sessions/${'x'.repeat(40)}`).message).toContain(`${'x'.repeat(23)}…`)
  })
})
