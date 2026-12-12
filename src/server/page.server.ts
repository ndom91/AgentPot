import { redirect } from '@tanstack/react-router'
import { setResponseHeader } from '@tanstack/react-start/server'
import { readAuthState } from './auth-guard.server'
import { countEvents, getRetentionPolicy } from './events.mjs'

export async function operatorPage(next: string) {
  setResponseHeader('cache-control', 'no-store')
  const { user, hasOperator } = await readAuthState()
  if (!user) {
    if (!hasOperator) throw redirect({ to: '/setup' })
    throw redirect({ to: '/login', search: { next } })
  }
  return { username: user.username ?? user.name, eventCount: countEvents(), policy: getRetentionPolicy() }
}
