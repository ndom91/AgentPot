import { expect, it } from 'vitest'
import { countryOf } from './geo'

it('looks up public addresses offline and skips private, mapped-private and invalid ones', () => {
  expect(countryOf('8.8.8.8')).toBe('US')
  expect(countryOf('::ffff:8.8.8.8')).toBe('US')
  for (const address of ['127.0.0.1', '::1', '10.0.0.1', '192.0.2.1', '::ffff:10.0.0.1', 'unknown', ''])
    expect(countryOf(address)).toBeUndefined()
})
