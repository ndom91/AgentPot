import { isNotFound, isRedirect } from '@tanstack/react-router'
import { createCsrfMiddleware, createMiddleware, createServerOnlyFn, createStart } from '@tanstack/react-start'

const consoleHeaders = createMiddleware({ type: 'request' }).server(async ({ next }) => {
  const { setResponseHeader } = await import('@tanstack/react-start/server')
  setResponseHeader('Cache-Control', 'private, no-store')
  setResponseHeader('Referrer-Policy', 'same-origin')
  setResponseHeader('X-Content-Type-Options', 'nosniff')
  setResponseHeader('X-Frame-Options', 'DENY')
  return next()
})

// Behind a TLS-terminating proxy, the request URL can use HTTP even though the browser uses HTTPS.
const matchesOrigin = createServerOnlyFn(async (origin: string, request: Request) => {
  const { consoleOrigin } = await import('./server/deployment')
  return origin === (consoleOrigin() ?? new URL(request.url).origin)
})

const csrf = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === 'serverFn',
  origin: (origin, ctx) => matchesOrigin(origin, ctx.request),
})

// Every server function error gets an ID that's logged here and shown on the error page.
// Redirects and not-founds are control flow, not errors, and pass straight through.
const errorIds = createMiddleware({ type: 'function' }).server(async ({ next }) => {
  try {
    return await next()
  } catch (error) {
    if (isRedirect(error) || isNotFound(error)) throw error
    const { tagServerError } = await import('./server/console-error')
    throw await tagServerError(error)
  }
})

export const startInstance = createStart(() => ({
  requestMiddleware: [consoleHeaders, csrf],
  functionMiddleware: [errorIds],
}))
