import { createFileRoute, Outlet } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { AppLayout } from '../components/AppLayout'
import { safeNextPath } from '../lib/next-path'

const getShell = createServerFn({ method: 'GET' })
  .validator((next: unknown) => safeNextPath(next) ?? '/')
  .handler(async ({ data }) => {
    const { operatorPage } = await import('../server/page.server')
    return operatorPage(data)
  })

export const Route = createFileRoute('/_operator')({
  gcTime: 0,
  loader: ({ location }) => getShell({ data: location.href }),
  component: Operator,
})

function Operator() {
  const shell = Route.useLoaderData()
  return (
    <AppLayout {...shell}>
      <Outlet />
    </AppLayout>
  )
}
