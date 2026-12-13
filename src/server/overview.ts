import { newErrorId } from '../lib/error-id.ts'
import type { Kind } from '../lib/lure-config.ts'
import {
  decoyState,
  emptyHours,
  hourFilter,
  hourKey,
  hourMs,
  type Period,
  rangeFor,
  rankedStatuses,
} from '../lib/overview.ts'
import { visitorInput } from './capture-schema.ts'
import { database, visibleTraffic } from './database.ts'
import { endpointBases } from './deployment.ts'
import { listenerStatus } from './events.mjs'
import { interactionPreview, type Session } from './overview-interaction.ts'

// Events displays one row per request. The transport record supplies its UTC
// timestamp, while the related protocol record carries the input and identity.
const visible = visibleTraffic('e')
// A protocol record can outlive its transport, or arrive before a stream ends.
// In either case use one representative, just as the Events list does.
const recorded = `(nullif(e.request_id,'') IS NULL OR e.id=(
  SELECT coalesce(min(id) FILTER (WHERE operation='http_request'),min(id))
  FROM events WHERE request_id=e.request_id))`
const interactions = `('message','chat_completion','completion','tool_call')`
const rows = `SELECT e.id,e.timestamp,e.lure,coalesce(e.lure_id,e.lure) AS instance,
  e.http_status AS status, coalesce(i.id,e.id) AS inputId,
  CASE WHEN e.lure='mcp' THEN json_extract(e.request_meta,'$.session')
    ELSE coalesce(i.correlation,e.correlation) END AS session,
  CASE e.lure
    WHEN 'agent' THEN coalesce(i.operation,e.operation)='message' AND
      coalesce(json_extract(e.request_meta,'$.hasMessage'),
        CASE WHEN json_valid(coalesce(i.evidence,e.evidence))
        THEN length(json_extract(coalesce(i.evidence,e.evidence),'$.visitor_message'))>0 ELSE 1 END,0)
    WHEN 'openai' THEN coalesce(i.operation,e.operation) IN ('chat_completion','completion')
    WHEN 'mcp' THEN coalesce(i.operation,e.operation)='tool_call'
    ELSE 0 END AS interacted,
  ${visitorInput('coalesce(i.visitor_field,e.visitor_field)', 'coalesce(i.evidence,e.evidence)')} AS captured,
  EXISTS(SELECT 1 FROM evaluation_links WHERE event_id=e.id OR event_id=i.id) AS fromRun
  FROM events e LEFT JOIN events i ON i.id=(
    SELECT id FROM events WHERE request_id=nullif(e.request_id,'') AND operation IN ${interactions} LIMIT 1)
  WHERE e.timestamp BETWEEN ? AND ? AND ${recorded} AND ${visible}
  ORDER BY e.timestamp DESC,e.id DESC`

type Row = {
  id: number
  timestamp: string
  lure: string
  instance: string
  status: number | null
  inputId: number
  session: string | null
  interacted: number
  captured: number
  fromRun: number
}

function counts(size: number) {
  return { requests: 0, rejected: 0, interactions: 0, buckets: Array<number>(size).fill(0) }
}

function inventory(size: number) {
  const configured = database().prepare('SELECT id,name,kind,path,enabled FROM lures ORDER BY rowid').all() as {
    id: string
    name: string
    kind: Kind
    path: string
    enabled: number
  }[]
  return configured.map((l) => ({ ...l, enabled: !!l.enabled, deleted: false, ...counts(size) }))
}

// The all-retained view needs counts and bounds, not hundreds of days of
// hourly cells or any captured content. Use the same representative as the field.
function trafficKind(lure: unknown): Kind {
  return lure === 'mcp' || lure === 'openai' || lure === 'a2a' ? lure : 'http'
}

export function retainedTraffic(address?: string) {
  const lures = inventory(0)
  const unrouted = counts(0)
  const db = database()
  const groups = db
    .prepare(`SELECT e.lure,coalesce(e.lure_id,e.lure) AS instance,e.lure_name AS name,
    count(*) AS requests,min(e.timestamp) AS first,max(e.timestamp) AS last
    FROM events e WHERE ${recorded} AND ${visible} ${address ? 'AND e.source=?' : ''}
    GROUP BY e.lure,coalesce(e.lure_id,e.lure)`)
    .all(...(address ? [address] : []))
  let events = 0
  let from: string | null = null
  let until: string | null = null
  for (const group of groups) {
    const n = Number(group.requests)
    events += n
    if (!from || String(group.first) < from) from = String(group.first)
    if (!until || String(group.last) > until) until = String(group.last)
    if (group.lure === 'unmatched') unrouted.requests += n
    else {
      const lure = lures.find((l) => l.id === group.instance)
      if (lure) lure.requests += n
      else
        lures.push({
          id: String(group.instance),
          kind: trafficKind(group.lure),
          name: `${group.name ?? group.instance} (deleted)`,
          enabled: false,
          deleted: true,
          path: '',
          ...counts(0),
          requests: n,
        })
    }
  }
  return { range: { from, until }, stats: { events }, lures, unrouted }
}

function tail(end: string) {
  return database()
    .prepare(`SELECT e.id,e.timestamp,e.lure,e.lure_id AS lureId,http_method AS method,http_path AS path,http_status AS status,
      json_extract(request_meta,'$.rpcMethod') AS rpc,json_extract(request_meta,'$.requestedTool') AS tool
      FROM events e WHERE e.timestamp<=? AND ${recorded} AND ${visible}
      ORDER BY timestamp DESC,id DESC LIMIT 10`)
    .all(end) as {
    id: number
    timestamp: string
    lure: string
    lureId: string | null
    method: string | null
    path: string | null
    status: number | null
    rpc: string | null
    tool: string | null
  }[]
}

function summarize(range: ReturnType<typeof rangeFor>, selected?: string) {
  const db = database()
  const { period } = range
  const hours = emptyHours(range)
  const start = Date.parse(range.from)
  const today = range.until.slice(0, 10)
  const current = range.until.slice(0, 13)
  const size = period === '24h' ? 24 : 28
  const width = (Date.parse(range.until) - start) / size
  const lures = inventory(size)
  const byId = new Map(lures.map((l) => [l.id, l]))
  const unrouted = counts(size)
  const statuses: Record<number, number> = {}
  const sessions = new Map<string, Session>()
  const recent: Session[] = []
  const bucketCount = period === '24h' ? 24 : range.days
  const bucketFor = (time: number) =>
    Math.min(bucketCount - 1, Math.floor((time - start) / (period === '24h' ? hourMs : 24 * hourMs)))
  const buckets = () => Array<number>(bucketCount).fill(0)
  const bars = { events: buckets(), sessions: buckets(), inputs: buckets(), rejected: buckets() }
  const minutes = selected ? Array<number>(60).fill(0) : undefined
  const stats = {
    events: 0,
    eventsToday: 0,
    sessions: 0,
    startedToday: 0,
    startedThisHour: 0,
    fromRuns: 0,
    inputs: 0,
    httpSessions: 0,
    rejected: 0,
    bars,
    newByKind: { http: 0, mcp: 0, openai: 0, a2a: 0 },
  }
  for (const record of db.prepare(rows).iterate(range.from, range.until)) {
    const r = record as Row
    const time = Date.parse(r.timestamp)
    const index = Math.floor((time - range.first) / hourMs)
    const cell = hours[index]
    const bucket = bucketFor(time)
    bars.events[bucket]++
    if (minutes && selected && r.timestamp.startsWith(selected)) minutes[Number(r.timestamp.slice(14, 16))]++
    const id = r.lure === 'unmatched' ? 'unrouted' : r.instance
    const kind = trafficKind(r.lure)
    if (id !== 'unrouted' && !byId.has(id)) {
      // Retention preserves the original label even after a lure is removed.
      const name = db.prepare('SELECT lure_name FROM events WHERE id=?').get(r.id)?.lure_name
      const deleted = {
        id,
        kind,
        name: `${name ?? id} (deleted)`,
        deleted: true,
        enabled: false,
        path: '',
        ...counts(size),
      } as const
      lures.push(deleted)
      byId.set(id, deleted)
    }
    const lure = byId.get(id) ?? unrouted
    lure.requests++
    lure.buckets[Math.min(size - 1, Math.floor((time - start) / width))]++
    stats.events++
    if (r.timestamp.startsWith(today)) stats.eventsToday++
    if (r.captured) {
      bars.inputs[bucket]++
      stats.inputs++
      cell.inputs++
    }
    cell.events++
    cell.byLure[id] = (cell.byLure[id] ?? 0) + 1
    if (r.status && r.status >= 400 && r.status < 600) {
      bars.rejected[bucket]++
      stats.rejected++
      cell.rejected++
      cell.statuses[r.status] = (cell.statuses[r.status] ?? 0) + 1
      lure.rejected++
      statuses[r.status] = (statuses[r.status] ?? 0) + 1
    }
    if (r.interacted) {
      cell.interactions++
      lure.interactions++
    }
    if (!r.session && !r.interacted) continue
    const key = r.session ? JSON.stringify([id, r.session]) : `request:${r.id}`
    let session = sessions.get(key)
    if (!session) {
      session = {
        id: r.session,
        kind,
        instance: id,
        name: byId.get(id)?.name ?? id,
        first: r.id,
        started: r.timestamp,
        last: r.timestamp,
        fromRun: false,
        inputHour: -1,
        hour: -1,
        interaction: null,
      }
      sessions.set(key, session)
    }
    session.first = Math.min(session.first, r.id)
    session.started = r.timestamp
    session.fromRun ||= !!r.fromRun
    // Rows are newest first, so each session visits a given hour only once.
    if (r.session && kind === 'http' && r.captured && session.inputHour !== index) {
      cell.httpSessions++
      session.inputHour = index
    }
    if (r.session && session.hour !== index) {
      cell.sessions++
      session.hour = index
    }
    if (r.interacted && !session.interaction) {
      session.interaction = { event: r.id, input: r.inputId, time: r.timestamp }
      if (recent.length < 4) recent.push(session)
    }
  }
  // Attribute each session once, to its first activity inside the window.
  for (const s of sessions.values()) if (s.id) bars.sessions[bucketFor(Date.parse(s.started))]++
  // Sessions spanning the boundary keep their retained start and MCP link.
  if (sessions.size) {
    const earlier = db.prepare(`SELECT id,coalesce(lure_id,lure) AS instance,timestamp,
      CASE WHEN lure='mcp' THEN json_extract(request_meta,'$.session') ELSE correlation END AS session,
      EXISTS (SELECT 1 FROM evaluation_links WHERE event_id=e.id) AS fromRun
      FROM events e WHERE timestamp<? AND (operation='message' OR (lure='mcp' AND operation='http_request'))
      AND ${visible}`)
    for (const r of earlier.iterate(range.from)) {
      if (!r.session) continue
      const s = sessions.get(JSON.stringify([r.instance, r.session]))
      if (!s) continue
      s.first = Math.min(s.first, Number(r.id))
      if (String(r.timestamp) < s.started) s.started = String(r.timestamp)
      s.fromRun ||= !!r.fromRun
    }
  }
  for (const s of sessions.values()) {
    if (!s.id) continue
    stats.sessions++
    if (s.started >= range.from) hours[s.hour].startedThisHour++
    if (s.started.startsWith(today)) stats.startedToday++
    if (s.started.startsWith(current)) {
      stats.startedThisHour++
      stats.newByKind[s.kind]++
    }
    if (s.fromRun) stats.fromRuns++
    if (s.inputHour !== -1) stats.httpSessions++
  }
  return { hours, stats: { ...stats, statuses: rankedStatuses(statuses) }, lures, unrouted, recent, minutes }
}

function aggregate(period: Period, now: Date, since: number, selected?: string) {
  const db = database()
  const range = rangeFor(period, now)
  const { hours, stats, lures, unrouted, recent, minutes } = summarize(range, selected)
  const errors: { interaction?: string; tail?: string } = {}
  let latestInteraction = null
  let earlier: ReturnType<typeof interactionPreview>['earlier'] = []
  try {
    ;({ latestInteraction, earlier } = interactionPreview(recent))
  } catch (error) {
    errors.interaction = newErrorId()
    console.error(errors.interaction, error)
  }
  let events: ReturnType<typeof tail> = []
  try {
    events = tail(range.until)
  } catch (error) {
    errors.tail = newErrorId()
    console.error(errors.tail, error)
  }
  const newEvents =
    since < 0
      ? 0
      : Number(
          db
            .prepare(`SELECT count(*) AS n FROM events e WHERE id>? AND timestamp<=?
              AND ${recorded} AND ${visible}
              AND NOT EXISTS (SELECT 1 FROM events p WHERE p.request_id=nullif(e.request_id,'') AND p.id<=?)`)
            .get(since, range.until, since)?.n,
        )
  const decoy = listenerStatus(process.env.AGENTPOT_INSTANCE ?? '')
  return {
    range,
    selectedHour: minutes && selected ? detail(hours, range, stats.events, selected, minutes) : undefined,
    hours,
    lures,
    unrouted,
    latestInteraction,
    earlier,
    errors,
    tail: events,
    lastEvent: events.at(0)?.timestamp ?? null,
    newEvents,
    stats,
    decoy: decoyState(decoy),
    base: endpointBases(decoy?.address),
  }
}

export function overviewRevision(period: Period, now: Date) {
  const { from, until } = rangeFor(period, now)
  // The range count changes when requests age out of a rolling day, even
  // without a write. The retained count also catches purges outside the field.
  const row = database()
    .prepare(`SELECT (SELECT max(id) FROM events WHERE timestamp<=?) AS through,
    (SELECT count(*) FROM events WHERE timestamp BETWEEN ? AND ?) AS inRange,
    (SELECT count(*) FROM events) AS total, (SELECT group_concat(id||':'||version) FROM lures) AS registry,
    (SELECT max(id) FROM evaluations) AS run`)
    .get(until, from, until)
  return { through: Number(row?.through ?? 0), version: `${row?.total}:${row?.inRange}:${row?.registry}:${row?.run}` }
}

function detail(
  hours: ReturnType<typeof emptyHours>,
  range: ReturnType<typeof rangeFor>,
  total: number,
  h: string,
  minutes: number[] | undefined,
) {
  const index = hours.findIndex((cell) => !cell.outside && hourKey(cell) === h)
  if (index < 0 || !minutes) return null
  const cell = hours[index]
  const { from, until } = hourFilter(range, index)
  return { ...cell, h, from, until, minutes, share: total ? Math.round((cell.events * 100) / total) : 0 }
}

export function queryHour(h: string, period: Period = '7d', now = new Date()) {
  const range = rangeFor(period, now)
  const time = Date.parse(`${h}:00:00Z`)
  if (!Number.isFinite(time) || time > now.getTime() || time + hourMs <= Date.parse(range.from)) return null
  const db = database()
  db.exec('BEGIN')
  try {
    const { hours, stats, minutes } = summarize(range, h)
    return detail(hours, range, stats.events, h, minutes)
  } finally {
    db.exec('ROLLBACK')
  }
}

export function queryOverview(period: Period, now = new Date(), since = -1, selected?: string) {
  const db = database()
  db.exec('BEGIN')
  try {
    return { ...overviewRevision(period, now), ...aggregate(period, now, since, selected) }
  } finally {
    db.exec('ROLLBACK')
  }
}
