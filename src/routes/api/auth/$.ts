import { createFileRoute } from '@tanstack/react-router'

// Password sign-in and account creation must go through the guarded server functions.
const allowed = new Set([
  'GET /api/auth/get-session',
  'POST /api/auth/sign-out',
  'POST /api/auth/two-factor/enable',
  'POST /api/auth/two-factor/disable',
  'POST /api/auth/two-factor/verify-totp',
  'POST /api/auth/two-factor/verify-backup-code',
  'POST /api/auth/two-factor/generate-backup-codes',
  'GET /api/auth/passkey/generate-register-options',
  'POST /api/auth/passkey/verify-registration',
  'GET /api/auth/passkey/generate-authenticate-options',
  'POST /api/auth/passkey/verify-authentication',
  'GET /api/auth/passkey/list-user-passkeys',
  'POST /api/auth/passkey/delete-passkey',
])

async function handleAuth(request: Request) {
  if (!allowed.has(`${request.method} ${new URL(request.url).pathname}`)) return new Response(null, { status: 404 })
  const site = request.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin' && site !== 'none') return new Response(null, { status: 403 })
  const { getAuth } = await import('../../../server/auth')
  const response = await (await getAuth()).handler(request)
  response.headers.set('Cache-Control', 'no-store')
  return response
}

export const Route = createFileRoute('/api/auth/$')({
  server: {
    handlers: {
      GET: ({ request }) => handleAuth(request),
      POST: ({ request }) => handleAuth(request),
    },
  },
})
