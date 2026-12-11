import { describe, expect, it } from 'vitest'
import { normalizeEventSearch, validateEventQuery } from './event-search'

describe('Events search', () => {
  it('normalizes malformed URLs and prefers the older cursor when both are supplied', () => {
    expect(normalizeEventSearch({ lure: 'unknown', event: -1, before: 10, after: 12 })).toEqual({
      lure: undefined,
      event: undefined,
      before: 10,
      after: undefined,
    })
  })

  it.each([{ lure: 'unknown' }, { event: '10' }, { before: 0 }, { before: 10, after: 12 }])(
    'rejects invalid direct queries: %j',
    (input) => {
      expect(() => validateEventQuery(input)).toThrow('Invalid event query')
    },
  )

  it('preserves a valid filter, cursor and selection', () => {
    const search = { lure: 'openai', after: 5, event: 10 }
    expect(validateEventQuery(search)).toMatchObject(search)
  })
})
