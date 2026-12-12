import { createFileRoute } from '@tanstack/react-router'

async function handle({ request }: { request: Request }) {
  if (/^\/api\/retention(?:\/|$)/.test(new URL(request.url).pathname)) {
    const { retentionApi } = await import('../../server/retention-api.server')
    return retentionApi(request)
  }
  return Response.json(
    { error: 'Not found' },
    { status: 404, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } },
  )
}

// Unknown API paths answer in JSON instead of falling through to the console's HTML 404 page.
export const Route = createFileRoute('/api/$')({
  server: {
    handlers: { GET: handle, POST: handle, PUT: handle, PATCH: handle, DELETE: handle },
  },
})
