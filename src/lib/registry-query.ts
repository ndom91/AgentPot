import { type QueryClient, queryOptions } from '@tanstack/react-query'
import { getRegistry } from '../server/lure-actions'

export const registryQuery = queryOptions({
  queryKey: ['lures'],
  queryFn: ({ signal }) => getRegistry({ signal }),
  staleTime: 1000,
  retry: false,
})

export const registryLoader = {
  staleReloadMode: 'blocking' as const,
  async handler({ context, cause }: { context: { queryClient: QueryClient }; cause: string }) {
    if (import.meta.env.SSR || cause !== 'enter') return
    // The inventory and editor share data; let mounted pages refresh it in the background.
    if (!context.queryClient.getQueryData(registryQuery.queryKey))
      await context.queryClient.prefetchQuery(registryQuery)
  },
}
