import { redirect } from '@tanstack/react-router'
import { setResponseHeader } from '@tanstack/react-start/server'
import { readAuthState } from './auth-guard.server'
import { database, sessionMessages } from './database'
import { countEvents, getRetentionPolicy } from './events.mjs'

export function sidebarStats() {
  const counts = database()
    .prepare(`SELECT count(DISTINCT correlation) AS sessions,
    (SELECT count(*) FROM evaluations) AS runs,
    (SELECT page_count * page_size FROM pragma_page_count, pragma_page_size) AS databaseBytes
    FROM events WHERE ${sessionMessages}`)
    .get()
  return {
    sessions: Number(counts?.sessions),
    runs: Number(counts?.runs),
    databaseBytes: Number(counts?.databaseBytes),
  }
}

export async function operatorPage(next: string) {
  setResponseHeader('cache-control', 'no-store')
  const { user, hasOperator } = await readAuthState()
  if (!user) {
    if (!hasOperator) throw redirect({ to: '/setup' })
    throw redirect({ to: '/login', search: { next } })
  }
  return {
    username: user.username ?? user.name,
    eventCount: countEvents(),
    policy: getRetentionPolicy(),
    stats: sidebarStats(),
  }
}
