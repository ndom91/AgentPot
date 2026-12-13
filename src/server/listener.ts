import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { overviewHour, overviewWindow } from '../lib/overview'

const cursor = z
  .object({
    period: overviewWindow,
    h: overviewHour.optional(),
    through: z.int().nonnegative(),
    version: z.string(),
    until: z.iso.datetime(),
  })
  .optional()

export const getListener = createServerFn({ method: 'GET' })
  .validator(cursor)
  .handler(async ({ data }) => {
    const { setResponseHeader } = await import('@tanstack/react-start/server')
    setResponseHeader('cache-control', 'no-store')
    const { readAuthState } = await import('./auth-guard.server')
    if (!(await readAuthState()).user) return null
    const { listenerSnapshot } = await import('./page.server')
    const snapshot = listenerSnapshot()
    if (data) {
      const { overviewRevision, queryOverview } = await import('./overview')
      const now = new Date(snapshot.now)
      const { through, version } = overviewRevision(data.period, now)
      const prefix = data.period === '24h' ? 16 : 13
      if (
        through !== data.through ||
        version !== data.version ||
        !data.until.startsWith(now.toISOString().slice(0, prefix))
      ) {
        return { ...snapshot, update: queryOverview(data.period, now, data.through, data.h) }
      }
    }
    return snapshot
  })
