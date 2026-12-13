import { z } from 'zod'
import type { listenerStatus } from '../server/events.mjs'
import type { queryHour, queryOverview } from '../server/overview'
import { shortDuration } from './listener.ts'
import { ALL_SET_FILTER } from './request-filters.ts'

export const overviewWindow = z.enum(['24h', '7d', '30d'])
export const overviewHour = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT\d\d$/)
  .refine((h) => z.iso.datetime().safeParse(`${h}:00:00.000Z`).success)
export type HourDetail = NonNullable<ReturnType<typeof queryHour>>
export type Period = z.infer<typeof overviewWindow>
export type OverviewData = ReturnType<typeof queryOverview>
export type Hour = ReturnType<typeof emptyHours>[number]
export const hourMs = 3600000

export function rangeFor(period: Period, now: Date) {
  const midnight = new Date(now).setUTCHours(0, 0, 0, 0)
  const days = period === '24h' ? 2 : period === '7d' ? 7 : 30
  const first = midnight - (days - 1) * 24 * hourMs
  const start = period === '24h' ? now.getTime() - 24 * hourMs : first
  return { period, first, days, from: new Date(start).toISOString(), until: now.toISOString() }
}

export function emptyHours(range: ReturnType<typeof rangeFor>) {
  const start = Date.parse(range.from)
  const end = Date.parse(range.until)
  return Array.from({ length: range.days * 24 }, (_, i) => {
    const time = range.first + i * hourMs
    return {
      day: new Date(time).toISOString().slice(0, 10),
      hour: i % 24,
      events: 0,
      interactions: 0,
      sessions: 0,
      startedThisHour: 0,
      inputs: 0,
      httpSessions: 0,
      rejected: 0,
      statuses: {} as Record<number, number>,
      byLure: {} as Record<string, number>,
      outside: time + hourMs <= start || time > end,
    }
  })
}

export function hourFilter(range: ReturnType<typeof rangeFor>, index: number) {
  const time = range.first + index * hourMs
  return {
    window: 'all' as const,
    statuses: ALL_SET_FILTER,
    from: new Date(Math.max(time, Date.parse(range.from))).toISOString(),
    until: new Date(Math.min(time + hourMs - 1, Date.parse(range.until))).toISOString(),
  }
}

export function hourKey(cell: Hour) {
  return `${cell.day}T${String(cell.hour).padStart(2, '0')}`
}

export function sessionScope({ from, until }: { from: string; until: string }) {
  return {
    from,
    to: new Date(Date.parse(until) + 1).toISOString(),
    experiments: 'include' as const,
    source: 'overview' as const,
  }
}

export function rankedStatuses(counts: Record<number, number>) {
  return Object.entries(counts)
    .map(([status, n]) => ({ status: Number(status), n }))
    .sort((a, b) => b.n - a.n || a.status - b.status)
}

export function decoyState(decoy: ReturnType<typeof listenerStatus>) {
  return {
    listening: !!decoy?.fresh,
    addr: decoy?.address ?? null,
    lastHeartbeat: decoy?.seen || null,
    stopped: decoy?.stopped ?? null,
  }
}

export function relative(time: number, now: number) {
  return now - time < 1000 ? 'just now' : `${shortDuration(now - time)} ago`
}
