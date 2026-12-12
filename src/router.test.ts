import { describe, expect, it } from 'vitest'
import { getRouter } from './router'

describe('router', () => {
  it('isolates cached operator data between requests', () => {
    const first = getRouter().options.context.queryClient
    first.setQueryData(['shell'], { username: 'test' })
    expect(getRouter().options.context.queryClient.getQueryData(['shell'])).toBeUndefined()
    first.clear()
  })
  it('matches the home route', () => {
    const matches = getRouter().matchRoutes('/')

    expect(matches.at(-1)?.routeId).toBe('/_operator/')
  })
})
