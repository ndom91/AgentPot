import { z } from 'zod'
import type { queryAnalytics } from '../server/analytics'

export const protocols = { http: 'HTTP', mcp: 'MCP', openai: 'OpenAI', a2a: 'A2A', unmatched: 'Unrouted' }
export type Protocol = keyof typeof protocols
export const day = 86400000
export const sizes = { '10m': 600000, hour: 3600000, day }
export const scope = z.object({
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  protocol: z.enum(['http', 'mcp', 'openai', 'a2a', 'unmatched']).optional(),
  lure: z.string().max(80).optional(),
  experiments: z.enum(['exclude', 'include']).optional(),
})
export const analyticsQuery = scope
  .extend({ bucket: z.enum(['10m', 'hour', 'day']), compare: z.coerce.number().int().min(0).max(1).optional() })
  .refine((q) => {
    const span = Date.parse(q.to) - Date.parse(q.from)
    return span > 0 && span <= 366 * day && span <= sizes[q.bucket] * 1000
  })
export type Scope = z.infer<typeof scope>
export type AnalyticsQuery = z.infer<typeof analyticsQuery>
export type Board = ReturnType<typeof queryAnalytics>
export const options = scope.partial().extend({
  bucket: z.enum(['10m', 'hour', 'day']).optional(),
  compare: z.number().optional(),
  period: z.enum(['24h', '7d', '30d', 'custom']).optional(),
  selection: z
    .string()
    .regex(/^\d{1,15}:\d{1,15}$/)
    .optional(),
  pair: z.string().optional(),
  chart: z.boolean().optional(),
  sort: z.string().optional(),
  ascending: z.boolean().optional(),
})
export type Options = z.infer<typeof options>
export type Props = { data: Board; search: Options; update: (patch: Options) => void; phone: boolean }
export const num = (n: number | null) => (n === null ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: 1 }))
export const stamp = (n: number | string) =>
  new Date(n).toLocaleString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
export const dates = (a: string, b: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', year: 'numeric', day: 'numeric', month: 'short' }).formatRange(
    new Date(a),
    new Date(Date.parse(b) - 1),
  )
export function change(n: number | null, old: number | null, rate = false) {
  if (old === null || n === null) return 'no comparison'
  if (!old && !rate) return n ? '0 before' : 'unchanged'
  return `${n > old ? '↑' : n < old ? '↓' : '→'} ${num(Math.abs(n - old) * (rate ? 1 : 100 / old))} ${rate ? 'pts' : '%'}`
}
export const drill = scope.extend({
  reached: z.string().max(30).optional(),
  notReached: z.string().max(30).optional(),
  page: z.int().min(1).max(10000).optional(),
})
export type Drill = z.infer<typeof drill>
export const iso = (ms: number) => new Date(ms).toISOString()
export function previousRange({ from, to }: Scope) {
  return { from: iso(2 * Date.parse(from) - Date.parse(to)), to: from }
}
export function evidence(q: Scope) {
  return {
    from: q.from,
    until: iso(Date.parse(q.to) - 1),
    lure: q.protocol === 'http' ? ('agent' as const) : q.protocol,
    lureId: q.lure,
    experiments: q.experiments ?? ('exclude' as const),
    window: 'all' as const,
    statuses: { mode: 'exclude' as const, values: [] as string[] },
  }
}
