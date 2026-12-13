import { createFileRoute } from '@tanstack/react-router'
import { analyticsQuery } from '../../lib/analytics'
import { reportMiddleware } from '../../server/report-middleware'
export const Route = createFileRoute('/api/analytics')({
  server: {
    middleware: [reportMiddleware],
    handlers: {
      GET: async ({ request, context: { headers } }) => {
        const parsed = analyticsQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams))
        if (!parsed.success)
          return Response.json({ error: 'Invalid analytics range or filters' }, { headers, status: 400 })
        const { queryAnalytics } = await import('../../server/analytics')
        return Response.json(queryAnalytics(parsed.data), { headers })
      },
    },
  },
})
