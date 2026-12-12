import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from 'srvx'
import { staticMiddleware } from 'srvx/static'
import serverEntry from './dist/server/server.js'

const clientDir = join(dirname(fileURLToPath(import.meta.url)), 'dist', 'client')
const container = process.env.AGENTPOT_CONTAINER === '1'
if (container && (process.env.BETTER_AUTH_SECRET?.length ?? 0) < 32)
  throw new Error('BETTER_AUTH_SECRET must be at least 32 characters')

serve({
  port: Number.parseInt(process.env.PORT || '3000', 10),
  hostname: container ? '0.0.0.0' : '127.0.0.1',
  middleware: [
    (request, next) => {
      if (container && request.headers.get('host') !== '127.0.0.1:3000') return new Response(null, { status: 421 })
      return next()
    },
    staticMiddleware({ dir: clientDir }),
  ],
  fetch: (request) => serverEntry.fetch(request),
})
