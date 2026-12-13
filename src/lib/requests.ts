import { z } from 'zod'
import { lureName, normalizeEventSearch } from './event-search'
import {
  ALL_SET_FILTER,
  DEFAULT_STATUS,
  isSetFilterActive,
  type SetFilter,
  setFilter,
  setFilterIncludes,
} from './request-filters'

export const windows = { '1h': 'Last hour', '24h': 'Last 24 hours', '7d': 'Last 7 days', all: 'All retained' }
export const requestFilters = z.object({
  experiments: z.enum(['include', 'exclude']).optional(),
  measure: z.enum(['returning', 'errors', 'interactions', 'inputs']).optional(),
  group: z.enum(['tool', 'client', 'endpoint', 'status', 'rpc']).optional(),
  value: z.string().max(1024).optional(),
  linked: z.string().max(512).optional(),
  session: z.string().min(1).max(128).optional(),
  lures: setFilter.optional(),
  lureIds: setFilter.optional(),
  methods: setFilter.optional(),
  statuses: setFilter.optional(),
  lureId: z.string().min(1).max(80).optional(),
  peer: z.string().min(1).max(256).optional(),
  from: z.iso.datetime().optional(),
  until: z.iso.datetime().optional(),
  lure: z.enum(['agent', 'openai', 'mcp', 'a2a', 'unmatched']).optional(),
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

export const allRequests = { window: 'all', statuses: ALL_SET_FILTER } as const

// Older links use singular parameters. If both forms are present, both must match.
export function lureFilters(f: RequestSearch) {
  function selection(single?: string, set: SetFilter = ALL_SET_FILTER): SetFilter {
    if (!single) return set
    return { mode: 'include', values: setFilterIncludes(set, single) ? [single] : [] }
  }
  const families = selection(f.lure, f.lures)
  const instances = selection(f.lureId, f.lureIds)
  return {
    families,
    instances,
    matches: (family: string, id: string | null) =>
      setFilterIncludes(families, family) && setFilterIncludes(instances, id ?? family),
  }
}

// Removing a status or window must explicitly opt out of the list defaults.
export function activeFilters(f: RequestSearch) {
  const chips: { filter: string; label: string; search: RequestSearch }[] = []
  function add(filter: string, label: string, patch: RequestSearch) {
    chips.push({ filter, label, search: { ...f, ...patch } })
  }
  function list(value: SetFilter, format = (v: string) => v) {
    return `${value.mode === 'exclude' ? 'except ' : ''}${value.values.map(format).join(', ') || 'none'}`
  }
  if (f.experiments)
    add('experiments', `Experiments: ${f.experiments === 'include' ? 'included' : 'excluded'}`, {
      experiments: undefined,
    })
  if (f.measure)
    add(
      'measure',
      {
        returning: 'Returning sources',
        interactions: 'Successful interactions',
        errors: 'HTTP errors',
        inputs: 'Visitor inputs',
      }[f.measure],
      { measure: undefined },
    )
  if (f.group) add('group', `${f.group}: ${f.value}`, { group: undefined, value: undefined })
  if (f.linked) add('linked', `Linked ID: ${f.linked}`, { linked: undefined })
  if (f.lure) add('lure', `Lure: ${lureName(f.lure)}`, { lure: undefined })
  if (f.lureId) add('lureId', `Lure ID: ${f.lureId}`, { lureId: undefined })
  if (f.lureIds && isSetFilterActive(f.lureIds)) add('lureIds', `Lure IDs: ${list(f.lureIds)}`, { lureIds: undefined })
  if (f.session)
    add('session', f.session === 'none' ? 'Without a session' : `Session: ${f.session}`, { session: undefined })
  if (f.lures && isSetFilterActive(f.lures)) add('lures', `Lure: ${list(f.lures, lureName)}`, { lures: undefined })
  if (f.method) add('method', `Method: ${f.method}`, { method: undefined })
  if (f.methods && isSetFilterActive(f.methods)) add('methods', `Method: ${list(f.methods)}`, { methods: undefined })
  if (f.status) add('status', `Status: ${f.status}`, { status: undefined, statuses: f.statuses ?? ALL_SET_FILTER })
  if (f.statuses && isSetFilterActive(f.statuses))
    add('statuses', `Status: ${list(f.statuses)}`, { statuses: ALL_SET_FILTER })
  if (f.q) add('q', `Search: ${f.q}`, { q: undefined })
  if (f.peer) add('peer', `Address: ${f.peer}`, { peer: undefined })
  if (f.from)
    add('from', `From: ${f.from}`, { from: undefined, measure: f.measure === 'returning' ? undefined : f.measure })
  if (f.until) add('until', `Until: ${f.until}`, { until: undefined })
  if (f.window !== 'all') add('window', windows[f.window ?? '24h'], { window: 'all' })
  return chips
}

export function eventListFilters(search: RequestSearch) {
  const filters = requestFilters.parse(search)
  // Direct evidence links must still resolve even when the target is a 404.
  if (!filters.status && !filters.statuses)
    filters.statuses = search.event || search.request || search.session ? ALL_SET_FILTER : DEFAULT_STATUS
  return filters
}

export function normalizeRequests(input: Record<string, unknown>): RequestSearch {
  const legacy = normalizeEventSearch(input)
  const result: RequestSearch = { ...legacy }
  for (const [key, field] of Object.entries(requestQuery.shape)) {
    const value = field.safeParse(input[key])
    if (value.success && value.data !== undefined) Object.assign(result, { [key]: value.data })
  }
  if ((result.event || result.request) && !result.window) result.window = 'all'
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
