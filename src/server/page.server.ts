import { redirect } from '@tanstack/react-router'
import { getCookie, setResponseHeader } from '@tanstack/react-start/server'
import { enabledLures } from '../lib/lures'
import { readAuthState } from './auth-guard.server'
import { database, sessionMessages } from './database'
import { countEvents, getRetentionPolicy } from './events.mjs'

export function sidebarStats() {
  const counts = database()
    .prepare(`SELECT count(DISTINCT correlation) AS sessions,
    (SELECT count(*) FROM evaluations) AS runs
    FROM events WHERE ${sessionMessages}`)
    .get()
  return {
    sessions: Number(counts?.sessions),
    runs: Number(counts?.runs),
    lures: enabledLures(process.env.AGENTPOT_LURES).length,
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
    username: user.username ?? user.name,
    eventCount: countEvents(),
    policy: getRetentionPolicy(),
    stats: sidebarStats(),
  }
}
