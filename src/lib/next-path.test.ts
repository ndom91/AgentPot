import { describe, expect, it } from 'vitest'
import { safeNextPath } from './next-path'

describe('safeNextPath', () => {
  it('keeps same-origin relative paths', () => {
    expect(safeNextPath('/')).toBe('/')
    expect(safeNextPath('/?event=12&lure=mcp')).toBe('/?event=12&lure=mcp')
    expect(safeNextPath('/events?q=%2Fmodels')).toBe('/events?q=%2Fmodels')
  })

  it.each([
    'https://evil.example/',
    '//evil.example/path',
    '/folder/..//other.example',
    '/%2Fother.example',
    '/%5cother.example',
    '/login#again',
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
