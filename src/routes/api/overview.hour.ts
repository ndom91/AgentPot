import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { overviewHour, overviewWindow } from '../../lib/overview'
import { reportMiddleware } from '../../server/report-middleware'

const selection = z.object({
  h: overviewHour,
  window: overviewWindow.default('7d'),
  until: z.iso.datetime().optional(),
})

export const Route = createFileRoute('/api/overview/hour')({
  server: {
    middleware: [reportMiddleware],
    handlers: {
      GET: async ({ request, context: { headers } }) => {
        const input = selection.safeParse(Object.fromEntries(new URL(request.url).searchParams))
        if (!input.success) return Response.json({ error: 'Invalid hour' }, { headers, status: 400 })
        const { h, window, until } = input.data
        const now = new Date(until ? Math.min(Date.now(), Date.parse(until)) : Date.now())
        const { queryHour } = await import('../../server/overview')
        const hour = queryHour(h, window, now)
        if (!hour) return Response.json({ error: 'Outside window' }, { headers, status: 400 })
        return Response.json(hour, { headers })
      },
    },
  },
})
