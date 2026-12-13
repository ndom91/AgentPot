import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from 'srvx'
import { staticMiddleware } from 'srvx/static'
import serverEntry from './dist/server/server.js'
import { clientAddress, consoleOrigin, consoleProxy, privateBind } from './src/server/deployment.ts'
import { signupEnabled } from './src/server/signup.ts'

const clientDir = join(dirname(fileURLToPath(import.meta.url)), 'dist', 'client')
const assets = staticMiddleware({ dir: clientDir, maxAge: 31536000, immutable: true })
const files = staticMiddleware({ dir: clientDir })
const container = process.env.AGENTPOT_CONTAINER === '1'
const origin = consoleOrigin()
const bind = !container && origin ? privateBind() : null
const proxy = container && origin ? consoleProxy() : bind ? process.env.AGENTPOT_PROXY_IP : null
const port = Number.parseInt(process.env.PORT || '3000', 10)
if ((container || origin) && (process.env.BETTER_AUTH_SECRET?.length ?? 0) < 32)
  throw new Error('BETTER_AUTH_SECRET must be at least 32 characters')
let waitingForOperator = false
if (origin) {
  if (signupEnabled()) throw new Error('Set AGENTPOT_SIGNUP=off before publishing the console')
  const { countOperators } = await import('./src/server/auth.ts')
  if (!(await countOperators())) {
    if (!container) throw new Error('Run pnpm user:create before starting the HTTPS console')
    console.log('Waiting for the first operator. Run docker compose exec console npm run user:create')
    waitingForOperator = true
  }
}
const allowedHosts = origin ? [new URL(origin).host] : [`127.0.0.1:${port}`]
if (!container && !origin) allowedHosts.push(`localhost:${port}`)

serve({
  port,
  hostname: container ? '0.0.0.0' : (bind ?? '127.0.0.1'),
  middleware: [
    async (request, next) => {
      const peer = request.runtime?.node?.req?.socket.remoteAddress
      if (container && peer === '127.0.0.1' && request.method === 'GET' && new URL(request.url).pathname === '/healthz')
        return new Response(null, { status: 204 })
      if (proxy && peer !== proxy) return new Response(null, { status: 403 })
      const headers = request.headers
      if (!allowedHosts.includes(headers.get('host'))) return new Response(null, { status: 421 })
      if (origin) {
        if (headers.has('x-forwarded-host') && headers.get('x-forwarded-host') !== headers.get('host'))
          return new Response(null, { status: 421 })
        if (headers.get('x-forwarded-proto') !== 'https' || !clientAddress(headers.get('x-real-ip')))
          return new Response(null, { status: 400 })
        if (!['GET', 'HEAD'].includes(request.method) && headers.get('origin') !== origin)
          return new Response(null, { status: 403 })
        // Keep docker compose exec available without exposing first-run setup over HTTPS.
        if (waitingForOperator) {
          const { countOperators } = await import('./src/server/auth.ts')
          if (!(await countOperators()))
            return new Response('Waiting for the first operator.', {
              status: 503,
              headers: { 'Cache-Control': 'no-store' },
            })
          waitingForOperator = false
        }
      }
      return next()
    },
    (request, next) => {
      const hashed = /^\/assets\/[^/]+-[\w-]{8}\.(?:js|css|woff2?)$/.test(new URL(request.url).pathname)
      return hashed ? assets(request, next) : files(request, next)
    },
  ],
  fetch: (request) => serverEntry.fetch(request),
})
