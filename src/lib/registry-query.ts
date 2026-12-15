import { type QueryClient, queryOptions } from '@tanstack/react-query'
import { getRegistry } from '../server/lure-actions'
import { loadPage } from './operator-cache'

export const registryQuery = queryOptions({
  queryKey: ['lures'],
  queryFn: ({ signal }) => getRegistry({ data: { activity: true }, signal }),
  staleTime: 1000,
  retry: false,
})

export const registryConfigQuery = queryOptions({
  ...registryQuery,
  queryKey: ['lures', 'config'],
  queryFn: ({ signal }) => getRegistry({ data: { activity: false }, signal }),
})

function loader(query: typeof registryQuery) {
  return {
    staleReloadMode: 'blocking' as const,
    async handler({ context, cause }: { context: { queryClient: QueryClient }; cause: string }) {
      if (!import.meta.env.SSR && cause === 'enter') await loadPage(context.queryClient, query)
    },
  }
}

export const registryLoader = loader(registryQuery)
export const registryConfigLoader = loader(registryConfigQuery)
