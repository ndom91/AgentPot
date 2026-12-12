import { z } from 'zod'
import { normalizeEventSearch } from './event-search'

export const windows = { '1h': 'Last hour', '24h': 'Last 24 hours', '7d': 'Last 7 days', all: 'All retained' }
export const statuses = { '2xx': '2xx', '4xx': '4xx', '5xx': '5xx', rpc: 'JSON-RPC error' }
export const requestFilters = z.object({
  lureId: z.string().min(1).max(80).optional(),
  peer: z.string().min(1).max(256).optional(),
  from: z.iso.datetime().optional(),
  until: z.iso.datetime().optional(),
  lure: z.enum(['agent', 'openai', 'mcp', 'unmatched']).optional(),
  q: z.string().max(256).optional(),
  method: z.string().max(256).optional(),
  status: z.enum(['2xx', '4xx', '5xx', 'rpc']).optional(),
  window: z.enum(['1h', '24h', '7d', 'all']).optional(),
})
export const requestQuery = requestFilters.extend({
  request: z.string().min(1).max(128).optional(),
  event: z.int().positive().optional(),
  pages: z.int().min(1).max(2000).optional(),
  closed: z.boolean().optional(),
})
export type RequestSearch = z.infer<typeof requestQuery> & { before?: number; after?: number }
export function normalizeRequests(input: Record<string, unknown>): RequestSearch {
  const legacy = normalizeEventSearch(input)
  const result: RequestSearch = { ...legacy }
  for (const [key, field] of Object.entries(requestQuery.shape)) {
    const value = field.safeParse(input[key])
    if (value.success && value.data !== undefined) Object.assign(result, { [key]: value.data })
  }
  if (result.event && !result.window) result.window = 'all'
  return result
}

export const pauseMs = 500
export function interval(newer: string, older?: string) {
  if (!older) return { since: null, pause: null }
  const ms = Date.parse(newer) - Date.parse(older)
  return ms > pauseMs ? { since: null, pause: ms } : { since: ms, pause: null }
}

export function keySelection(key: string, index: number, count: number) {
  if (key === 'Escape') return 'close'
  if (!count) return
  if (key === 'Enter' && index >= 0) return 'open'
  if (key === 'ArrowDown') return Math.min(count - 1, index + 1)
  if (key === 'ArrowUp') return index < 0 ? count - 1 : Math.max(0, index - 1)
}
