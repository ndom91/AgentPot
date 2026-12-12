import { createServerFn } from '@tanstack/react-start'
import type { DeletionSnapshot } from './events.mjs'
import { assertSameOrigin } from './session'

export const getRetention = createServerFn({ method: 'GET' }).handler(async () => {
  const { setResponseHeader } = await import('@tanstack/react-start/server')
  setResponseHeader('cache-control', 'no-store')
  const { readAuthState } = await import('./auth-guard.server')
  const { user, hasOperator } = await readAuthState()
  if (!user) return { signedIn: false as const, hasOperator }
  const { getRetentionPolicy, getDeletionSnapshot } = await import('./events.mjs')
  return {
    signedIn: true as const,
    username: user.username ?? user.name,
    policy: getRetentionPolicy(),
    snapshot: getDeletionSnapshot(),
  }
})

export const deleteEverything = createServerFn({ method: 'POST' })
  .validator((input: unknown) => {
    const { count, lastIssuedId } = (input ?? {}) as DeletionSnapshot
    if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(lastIssuedId) || lastIssuedId < count) {
      throw new Error('Invalid deletion snapshot')
    }
    return { count, lastIssuedId }
  })
  .handler(async ({ data }) => {
    await assertSameOrigin()
    const { readAuthState } = await import('./auth-guard.server')
    if (!(await readAuthState()).user) return 'unauthorized' as const
    const { deleteEvents, EventsChangedError } = await import('./events.mjs')
    try {
      deleteEvents(null, data)
      return 'deleted' as const
    } catch (error) {
      if (error instanceof EventsChangedError) return 'changed' as const
      throw error
    }
  })
