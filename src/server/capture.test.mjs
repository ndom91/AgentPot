import { describe, expect, it } from 'vitest'
import { sanitizeEvidence } from './capture.mjs'

describe('capture policy', () => {
  it('redacts structured credential keys recursively and retains free text', () => {
    const capture = sanitizeEvidence({
      message: 'password=visible-in-free-text',
      nested: [{ apiKey: 'hidden', CLIENT_SECRET: 'hidden', dbPassword: 'hidden' }],
    })
    expect(capture.text).toContain('password=visible-in-free-text')
    expect(capture.text).not.toContain('hidden')
    expect(capture.redacted).toBe(true)
  })

  it('marks long values and deeply nested data as truncated', () => {
    const capture = sanitizeEvidence({
      text: 'a'.repeat(5000),
      nested: Array.from({ length: 20 }).reduce((v) => [v], ''),
    })
    expect(capture.truncated).toBe(true)
    expect(capture.text).toContain('[TRUNCATED')
  })
})
