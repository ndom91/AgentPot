import { describe, expect, it } from 'vitest'
import { getRouter } from './router'

describe('router', () => {
  it('matches the home route', () => {
    const matches = getRouter().matchRoutes('/')

    expect(matches.at(-1)?.routeId).toBe('/_operator/')
  })
})
