import { createFileRoute } from '@tanstack/react-router'
import { parseLure } from '../../lib/event-search'
import { requestFilters } from '../../lib/requests'

export const Route = createFileRoute('/api/export')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { readAuthState } = await import('../../server/auth-guard.server')
        const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
        if (!(await readAuthState()).user) return new Response('Unauthorized', { status: 401, headers })
        const params = new URL(request.url).searchParams
        const format = params.get('format')
        const conversation = params.get('conversation') ?? undefined
        const lure = parseLure(params.get('lure'))
        if (
          (format !== 'json' && format !== 'jsonl') ||
          (params.has('lure') && !lure) ||
          (conversation !== undefined && (lure || !conversation || conversation.length > 128))
        ) {
          return new Response('Invalid export filter', { status: 400, headers })
        }
        const { exportEvents } = await import('../../server/events.mjs')
        const filters = requestFilters.safeParse(Object.fromEntries(params))
        const now = Number(params.get('at') ?? Date.now())
        const through = Number(params.get('through') ?? Number.MAX_SAFE_INTEGER)
        if (
          !filters.success ||
          !Number.isSafeInteger(now) ||
          now < 0 ||
          now > 8640000000000000 ||
          !Number.isSafeInteger(through) ||
          through < 0
        )
          return new Response('Invalid export filter', { status: 400, headers })
        const { exportRequests } = await import('../../server/requests')
        const rows = conversation
          ? exportEvents({ conversation })
          : exportRequests(filters.data, params.get('raw') === '1', now, through)
        const json = format === 'json'
        headers.set(
          'Content-Disposition',
          `attachment; filename="agentpot-${conversation ? 'session' : 'requests'}.${format}"`,
        )
        headers.set('Content-Type', json ? 'application/json' : 'application/x-ndjson')
        const encoder = new TextEncoder()
        let first = true
        return new Response(
          new ReadableStream({
            start(controller) {
              if (json) controller.enqueue(encoder.encode('['))
            },
            pull(controller) {
              const row = rows.next()
              if (row.done) {
                if (json) controller.enqueue(encoder.encode(']'))
                controller.close()
                return
              }
              const line = JSON.stringify(row.value)
              controller.enqueue(encoder.encode(json ? (first ? line : `,${line}`) : `${line}\n`))
              first = false
            },
            cancel() {
              rows.return(undefined)
            },
          }),
          { headers },
        )
      },
    },
  },
})
