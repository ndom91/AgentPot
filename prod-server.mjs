import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from 'srvx'
import { staticMiddleware } from 'srvx/static'
import serverEntry from './dist/server/server.js'

const clientDir = join(dirname(fileURLToPath(import.meta.url)), 'dist', 'client')

serve({
  port: Number.parseInt(process.env.PORT || '3000', 10),
  hostname: process.env.HOST || '0.0.0.0',
  middleware: [staticMiddleware({ dir: clientDir })],
  fetch: (request) => serverEntry.fetch(request),
})
