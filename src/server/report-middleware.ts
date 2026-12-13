import { createMiddleware } from '@tanstack/react-start'
import { newErrorId } from '../lib/error-id'

export const reportMiddleware = createMiddleware().server(async ({ next }) => {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
  try {
    const { readAuthState } = await import('./auth-guard.server')
    if (!(await readAuthState()).user) return Response.json({ error: 'Unauthorized' }, { headers, status: 401 })
    return await next({ context: { headers } })
  } catch (error) {
    const id = newErrorId()
    console.error(id, error)
    return Response.json({ id }, { headers, status: 500 })
  }
})
