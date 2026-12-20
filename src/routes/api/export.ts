import { createFileRoute } from '@tanstack/react-router'
import { exportFilename } from '../../lib/download'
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
        const input: Record<string, unknown> = Object.fromEntries(params)
        try {
          for (const key of ['lures', 'lureIds', 'methods', 'statuses']) {
            if (params.has(key)) input[key] = JSON.parse(params.get(key) ?? '')
          }
        } catch {
          return new Response('Invalid export filter', { status: 400, headers })
        }
        const filters = requestFilters.safeParse(input)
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
          ? (await import('../../server/conversation-detail')).exportConversation(conversation)
          : exportRequests(filters.data, params.get('raw') === '1', now, through)
        const json = format === 'json'
        const filename = exportFilename(conversation ? 'agentpot-session' : 'agentpot-requests', format)
        headers.set('Content-Disposition', `attachment; filename="${filename}"`)
        headers.set('Content-Type', json ? 'application/json' : 'application/x-ndjson')
        const { exportStream } = await import('../../server/export-stream')
        const stream = exportStream(rows, json, request.signal)
        if (!stream)
          return new Response('Too many active exports', {
            status: 429,
            headers: { 'Retry-After': '5', 'Cache-Control': 'no-store' },
          })
        return new Response(stream, { headers })
      },
    },
  },
})
