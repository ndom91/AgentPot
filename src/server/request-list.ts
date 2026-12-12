import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { requestFilters, requestQuery } from '../lib/requests'

const cursor = z.object({
  offset: z.int().min(0).max(100000),
  through: z.int().nonnegative(),
  now: z.int().min(0).max(8640000000000000),
})
export type Cursor = z.infer<typeof cursor>

export const getRequests = createServerFn({ method: 'GET' })
  .validator(
    requestFilters.extend({
      pages: requestQuery.shape.pages,
      cursor: cursor.optional(),
      address: requestFilters.shape.peer,
      countOnly: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { requireOperator } = await import('./page.server')
    await requireOperator('/events')
    const { queryRequests } = await import('./requests')
    if (data.address) data.peer = data.address
    return queryRequests(data, data.cursor?.now, data.cursor, data.countOnly)
  })
