import { skipToken, useQuery } from '@tanstack/react-query'
import type { operatorPage } from '../server/page.server'

// The operator layout owns loading and refreshing this query.
export function useShell() {
  return useQuery<Awaited<ReturnType<typeof operatorPage>>>({ queryKey: ['shell'], queryFn: skipToken, enabled: false })
    .data
}
