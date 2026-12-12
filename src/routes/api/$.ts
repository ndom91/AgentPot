import { createFileRoute } from '@tanstack/react-router'

function missing() {
  return Response.json(
    { error: 'Not found' },
    { status: 404, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } },
  )
}

// Unknown API paths answer in JSON instead of falling through to the console's HTML 404 page.
export const Route = createFileRoute('/api/$')({
  server: {
    handlers: { GET: missing, POST: missing, PUT: missing, PATCH: missing, DELETE: missing },
  },
})
