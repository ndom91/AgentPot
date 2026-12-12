import type { QueryClient } from '@tanstack/react-query'

const reports = ['evaluation', 'overview', 'retention', 'shell']
const evidence = ['requests', 'request', 'sessions', 'history', 'lures']

export async function refreshOperator(client: QueryClient, change: 'evaluation' | 'retention') {
  const keys = change === 'retention' ? [...reports, ...evidence] : reports
  if (change === 'retention') {
    client.removeQueries({ type: 'inactive', predicate: (q) => keys.includes(String(q.queryKey[0])) })
  }
  await client.invalidateQueries({ predicate: (q) => keys.includes(String(q.queryKey[0])) })
}
