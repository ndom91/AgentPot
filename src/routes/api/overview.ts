import { createFileRoute } from '@tanstack/react-router'
import { overviewWindow } from '../../lib/overview'
import { reportMiddleware } from '../../server/report-middleware'

export const Route = createFileRoute('/api/overview')({
  server: {
    middleware: [reportMiddleware],
    handlers: {
      GET: async ({ request, context: { headers } }) => {
        const params = new URL(request.url).searchParams
        const { queryOverview, retainedTraffic } = await import('../../server/overview')
        if (params.get('window') === 'all') {
          const address = params.get('address')
          if (address && address.length > 128)
            return Response.json({ error: 'Invalid address' }, { headers, status: 400 })
          return Response.json(retainedTraffic(address || undefined), { headers })
        }
        const period = overviewWindow.safeParse(params.get('window') ?? '7d')
        if (!period.success) return Response.json({ error: 'Invalid window' }, { headers, status: 400 })
        return Response.json(queryOverview(period.data), { headers })
      },
    },
  },
})
