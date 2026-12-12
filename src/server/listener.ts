import { createServerFn } from '@tanstack/react-start'

export const getListener = createServerFn({ method: 'GET' }).handler(async () => {
  const { setResponseHeader } = await import('@tanstack/react-start/server')
  setResponseHeader('cache-control', 'no-store')
  const { readAuthState } = await import('./auth-guard.server')
  if (!(await readAuthState()).user) return null
  const { listenerSnapshot } = await import('./page.server')
  return listenerSnapshot()
})
