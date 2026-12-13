import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { newErrorId } from '../../lib/error-id'
import { overviewHour, overviewWindow } from '../../lib/overview'

const selection = z.object({
  h: overviewHour,
  window: overviewWindow.default('7d'),
  until: z.iso.datetime().optional(),
})

export const Route = createFileRoute('/api/overview/hour')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { readAuthState } = await import('../../server/auth-guard.server')
        const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
        if (!(await readAuthState()).user) return Response.json({ error: 'Unauthorized' }, { headers, status: 401 })
        const input = selection.safeParse(Object.fromEntries(new URL(request.url).searchParams))
        if (!input.success) return Response.json({ error: 'Invalid hour' }, { headers, status: 400 })
        const { h, window, until } = input.data
        const now = new Date(until ? Math.min(Date.now(), Date.parse(until)) : Date.now())
        try {
          const { queryHour } = await import('../../server/overview')
          const hour = queryHour(h, window, now)
          if (!hour) return Response.json({ error: 'Outside window' }, { headers, status: 400 })
          return Response.json(hour, { headers })
        } catch (error) {
          const id = newErrorId()
          console.error(id, error)
          return Response.json({ id }, { headers, status: 500 })
        }
      },
    },
  },
})
