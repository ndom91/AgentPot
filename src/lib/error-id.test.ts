import { describe, expect, it } from 'vitest'
import { newErrorId, readErrorId, topFrames, withErrorId } from './error-id'

describe('error IDs', () => {
  it('generates err_ plus 6 hex characters', () => {
    for (let i = 0; i < 50; i++) expect(newErrorId()).toMatch(/^err_[0-9a-f]{6}$/)
  })

  it('round-trips an ID through the message', () => {
    expect(readErrorId(withErrorId('database is locked', 'err_7f3c21'))).toEqual({
      id: 'err_7f3c21',
      message: 'database is locked',
    })
  })

  it('ignores messages without a trailing ID', () => {
    expect(readErrorId('boom [err_zzzzzz]')).toEqual({ id: undefined, message: 'boom [err_zzzzzz]' })
    expect(readErrorId('[err_7f3c21] then more')).toEqual({ id: undefined, message: '[err_7f3c21] then more' })
  })

  it('keeps the top three stack frames', () => {
    const stack = 'Error: x\n    at a (a.ts:1)\n    at b (b.ts:2)\n    at c (c.ts:3)\n    at d (d.ts:4)'
    expect(topFrames(stack)).toEqual(['at a (a.ts:1)', 'at b (b.ts:2)', 'at c (c.ts:3)'])
    expect(topFrames(undefined)).toEqual([])
  })
})
