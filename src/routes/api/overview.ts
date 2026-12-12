import { createFileRoute } from '@tanstack/react-router'
import { newErrorId } from '../../lib/error-id'
import { overviewWindow } from '../../lib/overview'

export const Route = createFileRoute('/api/overview')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { readAuthState } = await import('../../server/auth-guard.server')
        const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
        if (!(await readAuthState()).user) return Response.json({ error: 'Unauthorized' }, { headers, status: 401 })
        const period = overviewWindow.safeParse(new URL(request.url).searchParams.get('window') ?? '7d')
        if (!period.success) return Response.json({ error: 'Invalid window' }, { headers, status: 400 })
        const { queryOverview } = await import('../../server/overview')
        try {
          return Response.json(queryOverview(period.data), { headers })
        } catch (error) {
          const id = newErrorId()
          console.error(id, error)
          return Response.json({ id }, { headers, status: 500 })
        }
      },
    },
  },
})
