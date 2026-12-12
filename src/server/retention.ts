import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { maxRetainedEvents } from '../lib/retention'
import { assertSameOrigin } from './session'

export const getRetention = createServerFn({ method: 'GET' }).handler(async () => {
  const { requireOperator } = await import('./page.server')
  await requireOperator('/retention')
  const { getRetentionPolicy, getDeletionSnapshot, getStorage } = await import('./events.mjs')
  return {
    policy: getRetentionPolicy(),
    snapshot: getDeletionSnapshot(),
    storage: getStorage(),
  }
})

const change = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('all') }),
  z.object({ kind: z.literal('before'), date: z.iso.date() }),
  z.object({
    kind: z.literal('limits'),
    limits: z.object({
      days: z.int().min(1).max(365),
      maxEvents: z.int().min(2).max(maxRetainedEvents),
      maxMiB: z.int().min(1).max(512),
    }),
  }),
])
const review = z.object({
  lastRunId: z.int().nonnegative(),
  runs: z.int().nonnegative(),
  removedRuns: z.int().nonnegative(),
  count: z.int().nonnegative(),
  lastIssuedId: z.int().nonnegative(),
  revision: z.int().nonnegative(),
  removed: z.int().nonnegative(),
})

export const updateRetention = createServerFn({ method: 'POST' })
  .validator(z.object({ change, expected: review.optional() }))
  .handler(async ({ data }) => {
    await assertSameOrigin()
    const { readAuthState } = await import('./auth-guard.server')
    if (!(await readAuthState()).user) return 'unauthorized' as const
    const { changeRetention, EventsChangedError } = await import('./events.mjs')
    try {
      return changeRetention(data.change, data.expected)
    } catch (error) {
      if (error instanceof EventsChangedError) return 'changed' as const
      throw error
    }
  })
