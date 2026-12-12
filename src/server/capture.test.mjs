import { describe, expect, it } from 'vitest'
import { sanitizeEvidence } from './capture.mjs'

describe('capture policy', () => {
  it('redacts compound credential names before serialization', () => {
    const fields = ['private_key_pem', 'awsSecretAccessKey', 'authorization-header', 'passphrase', 'access_key']
    const capture = sanitizeEvidence({ nested: Object.fromEntries(fields.map((key) => [key, 'fixture'])) })
    expect(Object.values(JSON.parse(capture.text).nested)).toEqual(fields.map(() => '[REDACTED]'))
    expect(capture.redacted).toBe(true)
  })
  it('redacts token fields in nested arrays without scanning their surrounding text', () => {
    const result = sanitizeEvidence({
      text: 'token=visible',
      items: [{ token: 'a', ID_TOKEN: 'b', 'bearer-token': 'c', accessToken: 'd', tokens: 10 }],
    })
    expect(JSON.parse(result.text)).toEqual({
      text: 'token=visible',
      items: [
        {
          token: '[REDACTED]',
          ID_TOKEN: '[REDACTED]',
          'bearer-token': '[REDACTED]',
          accessToken: '[REDACTED]',
          tokens: 10,
        },
      ],
    })
  })
  it('counts dropped UTF-8 bytes separately for string and serialized JSON limits', () => {
    const result = sanitizeEvidence({ text: `${'a'.repeat(4095)}😀界` })
    expect(result.droppedStringBytes).toBe(7)
    expect(result.text).not.toContain('\\ud83d')
    const value = ['界'.repeat(4096), '界'.repeat(4096)]
    const serialized = JSON.stringify(value, null, 2)
    expect(sanitizeEvidence(value).droppedJsonBytes).toBe(Buffer.byteLength(serialized.slice(8192)))
  })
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
