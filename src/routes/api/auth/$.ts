import { createFileRoute } from '@tanstack/react-router'

async function handleAuth(request: Request) {
  // Account changes and sign-in must go through our guarded server functions.
  const path = new URL(request.url).pathname
  if (
    !(request.method === 'POST' && path === '/api/auth/sign-out') &&
    !(request.method === 'GET' && path === '/api/auth/get-session')
  )
    return new Response(null, { status: 404 })
  const { getAuth } = await import('../../../server/auth')
  return (await getAuth()).handler(request)
}

export const Route = createFileRoute('/api/auth/$')({
  server: {
    handlers: {
      GET: ({ request }) => handleAuth(request),
      POST: ({ request }) => handleAuth(request),
    },
  },
})
