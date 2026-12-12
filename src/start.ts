import { isNotFound, isRedirect } from '@tanstack/react-router'
import { createMiddleware, createStart } from '@tanstack/react-start'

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

export const startInstance = createStart(() => ({ functionMiddleware: [errorIds] }))
