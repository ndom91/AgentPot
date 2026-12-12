import { queryOptions, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, useLocation } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { AppLayout } from '../components/AppLayout'
import { ConsoleError } from '../components/ConsoleError'
import { Workspace } from '../components/Workspace'
import { safeNextPath } from '../lib/next-path'

const getShell = createServerFn({ method: 'GET' })
  .validator((next: unknown) => safeNextPath(next) ?? '/')
  .handler(async ({ data }) => {
    const { operatorPage } = await import('../server/page.server')
    return operatorPage(data)
  })

function shellQuery(next: string) {
  return queryOptions({
    queryKey: ['shell'],
    queryFn: ({ signal }) => getShell({ data: next, signal }),
    staleTime: 10_000,
    refetchInterval: 10_000,
  })
}

export const Route = createFileRoute('/_operator')({
  gcTime: 0,
  loader: async ({ context, location }) => {
    await context.queryClient.fetchQuery(shellQuery(location.href))
  },
  component: Operator,
  errorComponent: ConsoleError,
})

function Operator() {
  const next = useLocation({ select: (location) => location.href })
  const { data: shell } = useSuspenseQuery(shellQuery(next))
  return (
    <AppLayout {...shell}>
      <Workspace />
    </AppLayout>
  )
}
