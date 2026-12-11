import { describe, expect, it } from 'vitest'
import { safeNextPath } from './next-path'

describe('safeNextPath', () => {
  it('keeps same-origin relative paths', () => {
    expect(safeNextPath('/')).toBe('/')
    expect(safeNextPath('/?event=12&lure=mcp')).toBe('/?event=12&lure=mcp')
  })

  it.each([
    'https://evil.example/',
    '//evil.example/path',
    '/\\evil.example',
    '\\\\evil.example',
    '/\tevil',
    'javascript:alert(1)',
    'events',
    '',
    '/login',
    '/setup',
  ])('rejects %j', (value) => {
    expect(safeNextPath(value)).toBeUndefined()
  })

  it('rejects non-strings', () => {
    expect(safeNextPath(undefined)).toBeUndefined()
    expect(safeNextPath(['/'])).toBeUndefined()
  })
})
