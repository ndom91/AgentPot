import { type AnalyticsQuery, type Protocol, previousRange, type Scope, sizes } from '../lib/analytics'
import { heartbeatInterval, lateMultiplier } from '../lib/listener'
import { protocolFor } from '../lib/protocols'
import { annotations, labels, legacyFacts, runIds, success } from './analytics-facts'
import { database, readTransaction } from './database'
import { funnels, type History, type Hit, journeys, type Linked } from './journeys'
import { readLures } from './lure-store'
import { requestHistory, scanRange } from './requests'

export function retained(q: Scope, comparisonStart = Date.parse(q.from)) {
  return readTransaction(database(), () => readRetained(q, comparisonStart))
}

function readRetained(q: Scope, comparisonStart: number) {
  const runs = annotations(),
    legacy = legacyFacts()
  const rows: Hit[] = []
  const from = Date.parse(q.from)
  const prior: History = { peers: new Set(), issued: new Set() }
  const older: History = { peers: new Set(), issued: new Set() }
  let retainedFrom: number | null = null
  for (const r of requestHistory()) {
    const time = Date.parse(String(r.earliest))
    retainedFrom = Math.min(retainedFrom ?? time, time)
    if (
      time >= from ||
      (r.experiment && q.experiments !== 'include') ||
      (q.protocol && protocolFor(String(r.lure)) !== q.protocol) ||
      (q.lure && q.lure !== r.instance)
    )
      continue
    prior.peers.add(String(r.source))
    if (time < comparisonStart) older.peers.add(String(r.source))
    if (r.context) {
      const key = JSON.stringify(['a2a', r.instance, r.context])
      prior.issued.add(key)
      if (time < comparisonStart) older.issued.add(key)
    }
  }
  for (const row of scanRange(
    new Date(comparisonStart).toISOString(),
    Number.MAX_SAFE_INTEGER,
    new Date(q.to).toISOString(),
  )) {
    const time = Date.parse(row.timestamp)
    const protocol = protocolFor(row.lure)
    const instance = row.lureId ?? row.lure
    if ((q.protocol && protocol !== q.protocol) || (q.lure && q.lure !== instance)) continue
    legacy(row)
    rows.push({ ...row, protocol, instance, time, runs: runIds(row, runs) })
  }
  rows.reverse()
  const visible = q.experiments === 'include' ? rows : rows.filter((r) => !r.runs.length)
  return {
    retainedFrom,
    prior,
    older,
    experiments: rows.filter((r) => r.time >= from && r.runs.length),
    current: visible.filter((r) => r.time >= from),
    previous: visible.filter((r) => r.time < from),
  }
}
type Gap = { start: number; end: number }
function interruptions(now: number) {
  const db = database()
  const gaps = db.prepare('SELECT start,end FROM listener_gaps ORDER BY start').all() as Gap[]
  const last = db.prepare('SELECT stopped,seen FROM listener').get()
  if (last?.seen) {
    const start = Number(last.stopped ?? Number(last.seen) + heartbeatInterval * lateMultiplier)
    if (start < now) gaps.push({ start, end: now })
  }
  return gaps
}
export function coverage(from: number, to: number, first: number | null, gaps: Gap[]) {
  const start = Math.max(from, first ?? to)
  const missing = gaps.reduce((sum, g) => sum + Math.max(0, Math.min(to, g.end) - Math.max(start, g.start)), 0)
  return Math.max(0, to - start - missing)
}
const peers = (rows: Hit[]) => new Set(rows.map((r) => r.peer).filter((p) => p && p !== 'unknown'))
export function metrics(rows: Hit[], prior: History, sessions: Linked, covered: number, earlier: boolean) {
  const ips = peers(rows)
  const active = sessions.filter((s) => s.interactions)
  const errors = rows.filter((r) => (r.status ?? 0) >= 400)
  const routed = rows.filter((r) => r.protocol !== 'unmatched')
  return {
    requests: rows.length,
    sources: ips.size,
    interactions: rows.filter(success).length,
    returning: earlier ? [...ips].filter((ip) => prior.peers.has(ip)).length : null,
    depth: active.length ? active.reduce((n, s) => n + s.interactions, 0) / active.length : null,
    errorRate: rows.length ? (100 * errors.length) / rows.length : null,
    lureRate: routed.length ? (100 * errors.filter((r) => r.protocol !== 'unmatched').length) / routed.length : null,
    unroutedErrors: errors.filter((r) => r.protocol === 'unmatched').length,
    coverage: covered,
    linked: active.length,
  }
}
export function cap(values: number[]) {
  const nonzero = values.filter(Boolean).sort((a, b) => a - b)
  const raw = 3 * (nonzero[Math.floor((nonzero.length - 1) * 0.95)] ?? 1)
  const unit = 10 ** Math.floor(Math.log10(raw))
  return Math.min(Math.ceil(raw / unit) * unit, Math.max(1, ...values))
}
function findSpikes(buckets: { requests: number | null; interactions: number | null }[], ceiling: number) {
  const spikes = []
  for (let i = 0; i < buckets.length; ) {
    const start = i
    while ((buckets[i]?.requests ?? 0) > ceiling && buckets[i].interactions === 0) i++
    if (i === start) i++
    else if (i - start <= buckets.length * 0.1) spikes.push({ start, end: i - 1 })
  }
  return spikes
}
// Daily totals can hide a short burst with no engagement.
function hourlySpike(rows: Hit[], from: number, span: number) {
  const hours = Array.from({ length: Math.ceil(span / sizes.hour) }, () => ({ requests: 0, interactions: 0 }))
  for (const r of rows) {
    const h = hours[Math.floor((r.time - from) / sizes.hour)]
    h.requests++
    if (success(r)) h.interactions++
  }
  const run = findSpikes(hours, cap(hours.map((h) => h.requests)))[0]
  if (!run) return null
  return {
    start: from + run.start * sizes.hour,
    hours: run.end - run.start + 1,
    requests: hours.slice(run.start, run.end + 1).reduce((n, h) => n + h.requests, 0),
  }
}
function breakdowns(rows: Hit[], sessions: Linked, stats: ReturnType<typeof metrics>) {
  function ranked(...keys: (keyof ReturnType<typeof labels>)[]) {
    const groups = new Map<string, { group: (typeof keys)[number]; value: string; count: number }>()
    for (const row of rows) {
      const l = labels(row)
      for (const group of keys) {
        const value = l[group]
        if (!value) continue
        const item = groups.get(value) ?? { group, value, count: 0 }
        item.count++
        groups.set(value, item)
      }
    }
    return [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 8)
  }
  const active = sessions.filter((s) => s.interactions)
  const insufficient =
    active.length < 20
      ? { have: active.length, need: 20, reason: `Not enough linked sessions: ${active.length} so far, 20 needed.` }
      : null
  function histogram(measure: (s: Linked[number]) => number) {
    const values = Array<number>(6).fill(0)
    for (const s of active) values[measure(s)]++
    return { insufficient, values: insufficient ? [] : values }
  }
  return {
    tools: ranked('tool'),
    clients: ranked('client'),
    endpoints: ranked('endpoint'),
    statuses: ranked('status', 'rpc'),
    depth: histogram((s) => Math.min(s.interactions, 6) - 1),
    duration: histogram((s) => [1000, 10000, 60000, 600000, 1800000, Infinity].findIndex((x) => s.duration < x)),
    returning:
      stats.returning === null
        ? { values: [], insufficient: { have: 0, need: 1, reason: 'No retained data before this range.' } }
        : { values: [stats.sources - stats.returning, stats.returning], insufficient: null },
  }
}
export function queryAnalytics(q: AnalyticsQuery, now = Date.now()) {
  const from = Date.parse(q.from),
    to = Date.parse(q.to),
    span = to - from,
    size = sizes[q.bucket]
  const { current, prior, previous, older, retainedFrom, experiments } = retained(q, from - span)
  const gaps = interruptions(now)
    .map((g) => ({ start: Math.max(g.start, retainedFrom ?? to, from - span), end: Math.min(g.end, to) }))
    .filter((g) => g.end > g.start)
  const covered = (a: number, b: number) => coverage(a, Math.min(b, now), retainedFrom, gaps)
  const linked = journeys(current, prior)
  const stats = metrics(
    current,
    prior,
    linked.sessions,
    covered(from, to),
    retainedFrom !== null && retainedFrom < from,
  )
  const comparison = covered(from - span, from)
  const before =
    q.compare && comparison
      ? metrics(
          previous,
          older,
          journeys(previous, older).sessions,
          comparison,
          retainedFrom !== null && retainedFrom < from - span,
        )
      : null
  const registry = readLures(database()).map(({ id, kind, name, enabled, createdAt, offSince, path }) => ({
    id,
    kind: kind as Protocol,
    name,
    enabled,
    createdAt,
    offSince,
    path,
  }))
  const known = new Map(registry.map((l) => [l.id, l]))
  for (const r of [...previous, ...current])
    if (!known.has(r.instance))
      known.set(r.instance, {
        id: r.instance,
        kind: r.protocol,
        name: r.label ?? (r.protocol === 'unmatched' ? 'Unrouted' : r.instance),
        enabled: false,
        offSince: null,
        createdAt: '',
        path: '',
      })
  const selected = [...known.values()].filter(
    (l) => (!q.protocol || l.kind === q.protocol) && (!q.lure || q.lure === l.id),
  )
  const byInstance = Map.groupBy(current, (r) => r.instance)
  const previousByInstance = before ? Map.groupBy(previous, (r) => r.instance) : null
  const lures = selected.map((l) => {
    const rows = byInstance.get(l.id) ?? []
    return {
      ...l,
      requests: rows.length,
      sources: peers(rows).size,
      interactions: rows.filter(success).length,
      errors: rows.length ? (100 * rows.filter((r) => (r.status ?? 0) >= 400).length) / rows.length : null,
      previous: previousByInstance ? (previousByInstance.get(l.id)?.length ?? 0) : null,
      fresh: Date.parse(l.createdAt) >= from && Date.parse(l.createdAt) < to,
    }
  })
  const sourceIds = new Map<string, number>()
  const buckets = Array.from({ length: Math.ceil(span / size) }, (_, i) => {
    const start = from + i * size,
      end = Math.min(to, start + size)
    const available = covered(start, end)
    return {
      start,
      end,
      coverage: available,
      requests: available ? 0 : (null as number | null),
      interactions: available ? 0 : (null as number | null),
      byProtocol: { http: 0, openai: 0, mcp: 0, a2a: 0, unmatched: 0 },
      byLure: Object.create(null) as Record<string, { requests: number; interactions: number }>,
      prevRequests: before && covered(start - span, end - span) ? 0 : (null as number | null),
      experimentRequests: 0,
      sourceIds: [] as number[],
    }
  })
  for (const r of previous) {
    const b = buckets[Math.floor((r.time - from + span) / size)]
    if (before) b.prevRequests = (b.prevRequests ?? 0) + 1
  }
  for (const r of current) {
    const b = buckets[Math.floor((r.time - from) / size)],
      interaction = Number(success(r))
    b.requests = (b.requests ?? 0) + 1
    b.interactions = (b.interactions ?? 0) + interaction
    b.byProtocol[r.protocol]++
    b.byLure[r.instance] ??= { requests: 0, interactions: 0 }
    const lure = b.byLure[r.instance]
    lure.requests++
    lure.interactions += interaction
    if (r.runs.length) b.experimentRequests++
    if (r.peer && r.peer !== 'unknown') {
      const id = sourceIds.get(r.peer) ?? sourceIds.size
      sourceIds.set(r.peer, id)
      b.sourceIds.push(id)
    }
  }
  for (const bucket of buckets) bucket.sourceIds = [...new Set(bucket.sourceIds)]
  const ceiling = cap(buckets.map((b) => b.requests ?? 0))
  const spikes = findSpikes(buckets, ceiling)
  return {
    range: { ...q, previous: previousRange(q) },
    retainedFrom,
    gaps: gaps.filter((g) => g.end > from).map((g) => ({ ...g, start: Math.max(g.start, from) })),
    experiments: { ids: [...new Set(experiments.flatMap((r) => r.runs))], requests: experiments.length },
    metrics: { current: stats, previous: before, comparison },
    buckets,
    cap: ceiling,
    spikes,
    hourlySpike: q.bucket === 'day' ? hourlySpike(current, from, span) : null,
    registry,
    lures,
    hasLinkedMcp: linked.hasLinkedMcp,
    funnels: funnels(current, linked, new Set(selected.map((l) => l.kind))),
    breakdowns: breakdowns(current, linked.sessions, stats),
  }
}
