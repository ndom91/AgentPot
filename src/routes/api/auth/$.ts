import { createFileRoute } from '@tanstack/react-router'

async function handleAuth(request: Request) {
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
