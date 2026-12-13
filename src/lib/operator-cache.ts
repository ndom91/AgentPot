import type { FetchQueryOptions, QueryClient, QueryKey } from '@tanstack/react-query'

// For pages with their own error and retry UI, only wait on a cold cache.
// The mounted query handles stale data and exposes any prefetch error.
export async function loadPage<T, K extends QueryKey>(client: QueryClient, query: FetchQueryOptions<T, Error, T, K>) {
  if (client.getQueryData(query.queryKey) === undefined) await client.prefetchQuery(query)
}

const reports = ['experiments', 'analytics', 'overview', 'retention', 'shell']
const evidence = ['requests', 'request', 'sessions', 'history', 'lures']

export async function refreshOperator(client: QueryClient, change: 'experiments' | 'retention') {
  const keys = change === 'retention' ? [...reports, ...evidence] : reports
  if (change === 'retention') {
    client.removeQueries({ type: 'inactive', predicate: (q) => keys.includes(String(q.queryKey[0])) })
  }
  await client.invalidateQueries({ predicate: (q) => keys.includes(String(q.queryKey[0])) })
}
