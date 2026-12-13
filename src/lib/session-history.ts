import { queryOptions } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

export const sessionKey = z.string().min(1).max(128)
const page = z.int().min(1).max(10000).optional().catch(undefined)
export const historySearch = z.object({
  q: z.string().max(128).optional().catch(undefined),
  state: z.enum(['open', 'expired']).optional().catch(undefined),
  window: z.enum(['24h', '7d', '30d']).optional().catch(undefined),
  lure: z.string().max(80).optional().catch(undefined),
  page,
  requests: page,
})
const read = createServerFn({ method: 'GET' })
  .validator(historySearch.extend({ id: sessionKey }))
  .handler(async ({ data }) => {
    const { requireOperator } = await import('../server/page.server')
    await requireOperator(`/sessions/${encodeURIComponent(data.id)}`)
    const completion = /^openai-(\d+)$/.exec(data.id)
    if (completion) {
      const { queryRequestDetail } = await import('../server/requests')
      return queryRequestDetail({ event: Number(completion[1]), lure: 'openai', window: 'all' })
    }
    const { getConversation } = await import('../server/conversation-detail')
    return getConversation(data.id, data.q, Date.now(), data.requests, data)
  })

export function history(id: string, { q, requests, state, window, lure }: z.infer<typeof historySearch>) {
  const filters = { q, requests, state, window, lure }
  return queryOptions({
    queryKey: ['history', id, filters],
    queryFn: ({ signal }) => read({ data: { id, ...filters }, signal }),
    gcTime: import.meta.env.SSR ? Infinity : 10000,
    staleTime: 5000,
    refetchInterval: (query) =>
      query.state.data && 'state' in query.state.data && query.state.data.state === 'Active' ? 10000 : false,
  })
}
