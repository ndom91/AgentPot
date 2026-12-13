import type { sessionPage } from '../server/session-list'

export type SessionPage = ReturnType<typeof sessionPage>
export type SessionRow = SessionPage['sessions'][number]
export const windows = { '24h': 'Last 24 hours', '7d': 'Last 7 days', '30d': 'Last 30 days' }
export type SessionSearch = Partial<import('./analytics').Drill> & {
  q?: string
  lure?: string
  state?: 'open' | 'expired'
  window?: keyof typeof windows
  page?: number
  s?: string
  conversation?: string
}

export function groupSessions(rows: SessionRow[]) {
  const days: { date: string; count: number; open: number; bursts: SessionRow[][] }[] = []
  for (const row of rows) {
    const date = row.startedAt.slice(0, 10)
    let day = days.at(-1)
    if (!day || day.date !== date) {
      day = { date, count: 0, open: 0, bursts: [] }
      days.push(day)
    }
    day.count++
    if (row.state === 'Open') day.open++
    const burst = day.bursts.at(-1)
    const previous = burst?.at(-1)
    if (burst && previous && Date.parse(previous.startedAt) - Date.parse(row.startedAt) <= 30000) burst.push(row)
    else day.bursts.push([row])
  }
  return days
}

export function sharedSource(rows: SessionRow[]) {
  const first = rows[0]
  return (
    rows.length > 1 &&
    !!first.peer &&
    first.peer !== 'unknown' &&
    !!first.userAgent &&
    rows.every(
      (row) => row.sources === 1 && row.peer === first.peer && row.userAgent === first.userAgent && row.sameAgent,
    )
  )
}

export function elapsed(ms: number) {
  if (ms < 100) return `${ms} ms`
  if (ms < 1000) return `${(ms / 1000).toFixed(2)} s`
  if (ms < 60000) return `${+(ms / 1000).toFixed(1)} s`
  const seconds = Math.floor(ms / 1000) % 60
  return `${Math.floor(ms / 60000)} min${seconds ? ` ${seconds} s` : ''}`
}

export function clock(iso: string) {
  return iso.slice(11, 19)
}
