import { describe, expect, it } from 'vitest'
import { refreshOperator } from './lib/operator-cache'
import { getRouter } from './router'

describe('router', () => {
  it('refreshes linked reports after reviews and removes inactive evidence after retention', async () => {
    const client = getRouter().options.context.queryClient
    for (const key of ['listener', 'history', 'overview', 'request', 'requests', 'experiments', 'retention'])
      client.setQueryData([key, 1], 1)
    await refreshOperator(client, 'experiments')
    expect(client.getQueryState(['overview', 1])?.isInvalidated).toBe(true)
    expect(client.getQueryState(['requests', 1])?.isInvalidated).toBe(false)
    await refreshOperator(client, 'retention')
    expect(
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.queryKey),
    ).toEqual([['listener', 1]])
    client.clear()
  })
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
