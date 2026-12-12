import { redirect } from '@tanstack/react-router'
import { getCookie, setResponseHeader } from '@tanstack/react-start/server'
import { readAuthState } from './auth-guard.server'
import { database, sessionEntries } from './database'
import { proxiedDecoy } from './deployment'
import { countEvents, getRetentionPolicy, listenerStatus } from './events.mjs'

export function listenerSnapshot() {
  const instance = process.env.AGENTPOT_INSTANCE
  return {
    now: Date.now(),
    proxied: proxiedDecoy(),
    operator: process.env.AGENTPOT_OPERATOR_ADDRESS ?? null,
    decoy: instance ? listenerStatus(instance) : null,
  }
}

export function sidebarStats() {
  const counts = database()
    .prepare(`SELECT count(*) AS sessions,
    (SELECT count(*) FROM evaluations) AS runs
    FROM (SELECT 1 FROM (${sessionEntries}) GROUP BY lure,instance,correlation)`)
    .get()
  return {
    sessions: Number(counts?.sessions),
    runs: Number(counts?.runs),
    lures: Number(database().prepare('SELECT count(*) AS n FROM lures').get()?.n),
  }
}

export async function requireOperator(next: string) {
  setResponseHeader('cache-control', 'no-store')
  const { user, hasOperator } = await readAuthState()
  if (!user) {
    if (!hasOperator) throw redirect({ to: '/setup' })
    throw redirect({ to: '/login', search: { next } })
  }
  return user
}

export async function operatorPage(next: string) {
  const user = await requireOperator(next)
  return {
    limitsOpen: getCookie('agentpot-limits') === 'open',
    initialListener: listenerSnapshot(),
    username: user.username ?? user.name,
    eventCount: countEvents(),
    policy: getRetentionPolicy(),
    stats: sidebarStats(),
  }
}
