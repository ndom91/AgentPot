import { createFileRoute } from '@tanstack/react-router'
import { analyticsQuery } from '../../lib/analytics'
import { newErrorId } from '../../lib/error-id'
export const Route = createFileRoute('/api/analytics')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { readAuthState } = await import('../../server/auth-guard.server')
        const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
        if (!(await readAuthState()).user) return Response.json({ error: 'Unauthorized' }, { headers, status: 401 })
        const parsed = analyticsQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams))
        if (!parsed.success)
          return Response.json({ error: 'Invalid analytics range or filters' }, { headers, status: 400 })
        try {
          const { queryAnalytics } = await import('../../server/analytics')
          return Response.json(queryAnalytics(parsed.data), { headers })
        } catch (error) {
          const id = newErrorId()
          console.error(id, error)
          return Response.json({ id }, { headers, status: 500 })
        }
      },
    },
  },
})
