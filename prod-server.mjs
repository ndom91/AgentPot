import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from 'srvx'
import { staticMiddleware } from 'srvx/static'
import serverEntry from './dist/server/server.js'
import { clientAddress, consoleOrigin, privateBind } from './src/server/deployment.ts'
import { signupEnabled } from './src/server/signup.ts'

const clientDir = join(dirname(fileURLToPath(import.meta.url)), 'dist', 'client')
const container = process.env.AGENTPOT_CONTAINER === '1'
const origin = consoleOrigin()
const bind = !container && origin ? privateBind() : null
const port = Number.parseInt(process.env.PORT || '3000', 10)
if ((container || origin) && (process.env.BETTER_AUTH_SECRET?.length ?? 0) < 32)
  throw new Error('BETTER_AUTH_SECRET must be at least 32 characters')
if (origin) {
  if (signupEnabled()) throw new Error('Set AGENTPOT_SIGNUP=off before publishing the console')
  const { countOperators } = await import('./src/server/auth.ts')
  if (!(await countOperators())) throw new Error('Create an operator via loopback /setup before enabling HTTPS')
}
const allowedHosts = origin ? [new URL(origin).host] : [`127.0.0.1:${port}`]
if (!container && !origin) allowedHosts.push(`localhost:${port}`)

serve({
  port,
  hostname: container ? '0.0.0.0' : (bind ?? '127.0.0.1'),
  middleware: [
    (request, next) => {
      if (bind && request.runtime?.node?.req?.socket.remoteAddress !== process.env.AGENTPOT_PROXY_IP)
        return new Response(null, { status: 403 })
      const headers = request.headers
      if (!allowedHosts.includes(headers.get('host'))) return new Response(null, { status: 421 })
      if (origin) {
        if (headers.has('x-forwarded-host') && headers.get('x-forwarded-host') !== headers.get('host'))
          return new Response(null, { status: 421 })
        if (headers.get('x-forwarded-proto') !== 'https' || !clientAddress(headers.get('x-real-ip')))
          return new Response(null, { status: 400 })
        if (!['GET', 'HEAD'].includes(request.method) && headers.get('origin') !== origin)
          return new Response(null, { status: 403 })
      }
      return next()
    },
    staticMiddleware({ dir: clientDir }),
  ],
  fetch: (request) => serverEntry.fetch(request),
})
