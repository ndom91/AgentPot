import { createServerFn } from '@tanstack/react-start'

export const getSession = createServerFn({ method: 'GET' }).handler(async () => {
  const { getRequestHeaders } = await import('@tanstack/react-start/server')
  const { getAuth } = await import('./auth')
  const session = await (await getAuth()).api.getSession({ headers: getRequestHeaders() })
  return session?.user ?? null
})
