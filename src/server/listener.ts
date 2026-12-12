import { createServerFn } from '@tanstack/react-start'

export const getListener = createServerFn({ method: 'GET' }).handler(async () => {
  const { setResponseHeader } = await import('@tanstack/react-start/server')
  setResponseHeader('cache-control', 'no-store')
  const { readAuthState } = await import('./auth-guard.server')
  if (!(await readAuthState()).user) return null
  const { listenerStatus } = await import('./events.mjs')
  const instance = process.env.AGENTPOT_INSTANCE
  const decoy = instance ? listenerStatus(instance) : null
  return {
    now: Date.now(),
    operator: process.env.AGENTPOT_OPERATOR_ADDRESS ?? null,
    decoy,
  }
})
