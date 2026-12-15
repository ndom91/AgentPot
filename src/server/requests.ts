import { createHash } from 'node:crypto'
import { type DecoyObservation, decoyStages } from '../lib/decoys'
import { family, type Kind } from '../lib/lure-config'
import { setFilterIncludes } from '../lib/request-filters'
import { activeFilters, allRequests, interval, lureFilters, type RequestSearch } from '../lib/requests'
import { maxRetainedEvents } from '../lib/retention'
import { evidenceContext, evidenceFilter, runIds } from './analytics-facts'
import { database, llmRequests, mcpRequests, readTransaction, sessionMessages } from './database'
import { decoyParent } from './decoy-store'
import type { Event } from './events.mjs'

type Facts = {
  issuedSession?: boolean
  turn?: number
  historyLength?: number
  threadKey?: string
  systemKey?: string | null
  started?: boolean
  hasMessage?: boolean
  followUp?: boolean
  headers?: Record<string, string>
  country?: string
  session?: string | null
  policy?: string
  rpcMethod?: string
  rpcId?: number | string
  rpcError?: number
  rpcErrorMessage?: string
  rpcResult?: boolean
  client?: string
  clientVersion?: string
  requestedProtocol?: string
  protocol?: string
  server?: { name: string; version: string }
  tools?: string[]
  requestedTool?: string
  requestedResource?: string
  requestedPrompt?: string
  toolError?: boolean
  model?: string
  chunks?: number
  error?: string
  decoy?: DecoyObservation
  decoyOffered?: DecoyObservation
}
type Group = {
  firstId: number
  key: string
  timestamp: string
  lure: string
  lureId: string | null
  label: string | null
  peer: string
  verb: string | null
  path: string | null
  status: number | null
  bytesIn: number | null
  bytesOut: number | null
  duration: number | null
  outcome: string | null
  meta: string | null
  raw: string
  requestId: string | null
}
type Raw = Pick<Event, 'operation' | 'id' | 'timestamp' | 'detail' | 'correlation' | 'capture_status'>

const requestTime = "coalesce(min(timestamp) FILTER (WHERE operation='http_request'),min(timestamp))"
const requestGroup = "GROUP BY coalesce(nullif(request_id,''),'event-'||id)"
const excludeTests = "HAVING count(*) FILTER (WHERE correlation GLOB 'test_*')=0"

// Coverage includes experiments, but returning sources and issued contexts
// must be scoped separately. Keep the same request clock and test exclusion as Events.
export function requestHistory() {
  return database()
    .prepare(`SELECT lure,instance,source,experiment,context,min(time) AS earliest FROM (
    SELECT lure,coalesce(lure_id,lure) AS instance,source,${requestTime} AS time,
      max(id IN (SELECT event_id FROM evaluation_links)) AS experiment,
      CASE WHEN lure='a2a' AND json_extract(max(request_meta),'$.started')
        THEN json_group_array(correlation ORDER BY id) FILTER (WHERE operation='message') ->> 0 END AS context
    FROM events ${requestGroup} ${excludeTests}
  ) GROUP BY lure,instance,source,experiment,context`)
    .iterate()
}

export function eventsWithoutSession(from: string, until: string) {
  const counts = database()
    .prepare(`SELECT lure, count(*) AS n, sum(unlinked) AS unlinked FROM (
    SELECT lure, ${requestTime} AS time,
      count(*) FILTER (WHERE (${sessionMessages}) OR (${mcpRequests}) OR (${llmRequests}))=0 AS unlinked
    FROM events ${requestGroup} ${excludeTests}
  ) WHERE time BETWEEN ? AND ? GROUP BY lure`)
    .all(from, until)
  const byLure: Record<string, number> = {}
  let total = 0
  let events = 0
  for (const row of counts) {
    events += Number(row.n)
    if (row.unlinked) byLure[String(row.lure)] = Number(row.unlinked)
    total += Number(row.unlinked)
  }
  return { total, byLure, events, from, until }
}

// Keep evidence out of the grouping scan. A missing request ID must never join unrelated events.
function grouped(where: string, includeAll = false) {
  return `SELECT coalesce(nullif(request_id,''),'event-'||id) AS key, request_id AS requestId,
  ${requestTime} AS timestamp,
  min(id) AS firstId, lure, source AS peer,
  lure_id AS lureId,lure_name||CASE WHEN lure_id IN (SELECT id FROM lures) THEN '' ELSE ' (deleted)' END AS label,
  max(http_method) AS verb,max(http_path) AS path,max(http_status) AS status,
  max(request_bytes) AS bytesIn,max(response_bytes) AS bytesOut,max(duration_ms) AS duration,
  max(http_outcome) AS outcome,max(request_meta) AS meta,
  json_group_array(json_object('id',id,'timestamp',timestamp,'operation',operation,'detail',detail,
    'correlation',correlation,'capture_status',capture_status) ORDER BY id) AS raw
  FROM events WHERE ${where} ${requestGroup}
  ${includeAll ? '' : excludeTests}
  ORDER BY timestamp DESC,firstId DESC`
}

const rpcErrors: Record<number, string> = {
  [-32002]: 'resource not found',
  [-32700]: 'parse error',
  [-32600]: 'invalid request',
  [-32601]: 'not offered',
  [-32602]: 'invalid params',
}

function summary(method: string, f: Facts, events: Raw[], status: number | null, outcome: string | null) {
  if (outcome === 'aborted') return 'aborted'
  if (f.rpcError != null)
    return [
      rpcErrors[f.rpcError] ?? `JSON-RPC error ${f.rpcError}`,
      f.requestedResource || f.requestedPrompt || f.requestedTool,
    ]
      .filter(Boolean)
      .join(' · ')
  if (f.error) return f.error
  if (status && status >= 400) return `HTTP ${status}`
  if (f.decoy) return `${decoyStages[f.decoy.stage]} · ${f.decoy.name}`
  const interaction = events.find((e) => e.operation !== 'http_request' && e.operation !== 'request')
  switch (method) {
    case 'initialize':
      return (
        [f.client && `client ${f.client}`, f.protocol && `protocol ${f.protocol}`].filter(Boolean).join(' · ') || '—'
      )
    case 'notifications/initialized':
      return status === 202 ? 'accepted, no reply' : '—'
    case 'tools/list':
      return f.tools
        ? `${f.tools.length} ${f.tools.length === 1 ? 'tool' : 'tools'} listed`
        : events.find((e) => e.operation === 'http_request')?.detail || '—'
    case 'tools/call':
      return f.toolError
        ? 'tool error'
        : interaction?.operation === 'tool_call'
          ? `${interaction.detail} → static result`
          : '—'
    case 'resources/list':
      if (f.rpcResult) return 'no resources listed'
      break
    case 'resources/templates/list':
      if (f.rpcResult) return 'no resource templates listed'
      break
    case 'prompts/list':
      if (f.rpcResult) return 'no prompts listed'
      break
  }
  if (interaction?.operation === 'message') return interaction.detail.replace(/^question (\d+)$/, 'script step q$1')
  if (interaction?.operation === 'discovery')
    return interaction.detail.endsWith('/agent-card.json') ? 'Agent Card' : 'support directory'
  if (interaction?.operation === 'models') return f.model ?? 'models listed'
  if (interaction?.operation === 'chat_completion')
    return [f.model, f.chunks !== undefined ? `${f.chunks} chunks` : interaction.detail].filter(Boolean).join(' · ')
  return f.rpcResult ? 'JSON-RPC result' : interaction?.detail || '—'
}

function describe({ raw, meta, ...group }: Group) {
  const events: Raw[] = JSON.parse(raw)
  const facts: Facts = meta ? JSON.parse(meta) : {}
  const route = [group.verb, group.path].filter(Boolean).join(' ') || '—'
  const method =
    facts.rpcMethod ||
    events.find((e) => e.operation === 'request')?.detail ||
    events.find((e) => e.operation !== 'http_request')?.operation ||
    group.verb ||
    '—'
  const session =
    group.lure !== 'mcp' ? '—' : facts.session === undefined ? 'not stored' : (facts.session ?? 'none sent')
  const result = summary(method, facts, events, group.status, group.outcome)
  return {
    ...group,
    route,
    method,
    session,
    result,
    country: facts.country ?? null,
    rpcError: facts.rpcError ?? null,
    events,
    facts,
  }
}
export type RequestRecord = ReturnType<typeof describe>
function statusKey(row: RequestRecord) {
  if (row.status === 404) return '404'
  return row.rpcError !== null ? 'rpc' : String(row.status ?? 'none')
}

// Resolve an opaque MCP anchor once per scan. The same reported ID on another lure is unrelated.
function sessionMatch(key?: string) {
  if (!key) return
  const anchor = /^(mcp|llm)-(\d+)$/.exec(key)
  const lure = anchor?.[1] === 'llm' ? 'openai' : 'mcp'
  const thread =
    anchor &&
    database()
      .prepare(`SELECT lure_id,json_extract(request_meta,'$.session') AS session
    FROM events WHERE id=? AND ${lure === 'mcp' ? mcpRequests : llmRequests}`)
      .get(Number(anchor[2]))
  return (row: RequestRecord) => {
    if (row.lure === 'mcp' || (row.lure === 'openai' && (key === 'none' || lure === 'openai')))
      return key === 'none'
        ? !row.facts.session
        : !!thread && row.lure === lure && row.lureId === thread.lure_id && row.facts.session === thread.session
    const id = row.lure === 'agent' && row.events.find((event) => event.operation === 'message')?.correlation
    return key === 'none' ? !id : id === key
  }
}

function requestMatcher(filters: RequestSearch, context = evidenceContext(filters)) {
  const session = sessionMatch(filters.session)
  const lures = lureFilters(filters)
  const evidence = evidenceFilter(filters, lures.matches, context)
  const { q, method, status } = filters
  const term = q?.trim().toLowerCase()
  return (row: RequestRecord) => {
    if (session && !session(row)) return false
    if (!lures.matches(row.lure, row.lureId)) return false
    if (filters.methods && !setFilterIncludes(filters.methods, row.method)) return false
    if (filters.statuses && !setFilterIncludes(filters.statuses, statusKey(row))) return false
    if (filters.peer && row.peer !== filters.peer) return false
    if (filters.from && row.timestamp < filters.from) return false
    if (filters.until && row.timestamp > filters.until) return false
    if (method && row.method !== method) return false
    if (status && (status === 'rpc' ? row.rpcError === null : !String(row.status).startsWith(status[0]))) return false
    if (evidence && !evidence(row)) return false
    if (!term) return true
    return (
      row.peer.toLowerCase().startsWith(term) ||
      (typeof row.facts.session === 'string' && row.facts.session.toLowerCase().includes(term)) ||
      row.events.some((e) => String(e.id) === term.replace(/^#/, '') || e.correlation?.toLowerCase().includes(term)) ||
      (!!row.facts.decoy &&
        `${row.facts.decoy.name} ${decoyStages[row.facts.decoy.stage]}`.toLowerCase().includes(term)) ||
      `${row.method} ${row.route}`.toLowerCase().includes(term)
    )
  }
}

// One additional scan only for an empty first page. Count grouped requests,
// including older ones and 404s, with exactly the filters the links will use.
function relax(filters: RequestSearch, now: number, through: number, context: ReturnType<typeof evidenceContext>) {
  const variants = activeFilters(filters).map(({ filter, search }) => ({
    filter,
    cutoff: cutoffTime(search, now),
    matches: requestMatcher(search, context),
    count: 0,
  }))
  let total = 0
  for (const row of scan(allRequests, now, through)) {
    total++
    for (const option of variants) if (row.timestamp >= option.cutoff && option.matches(row)) option.count++
  }
  return [...variants.map(({ filter, count }) => ({ filter, count })), { filter: 'all', count: total }]
}

function cutoffTime(filters: RequestSearch, now: number) {
  const window = filters.window ?? '24h'
  return window === 'all' ? '' : new Date(now - { '1h': 1, '24h': 24, '7d': 168 }[window] * 3600000).toISOString()
}

export function* scan(filters: RequestSearch, now: number, through: number) {
  const cutoff = cutoffTime(filters, now)
  yield* scanRange(cutoff, through)
}

export function* scanRange(cutoff: string, through: number, until?: string) {
  // Select candidate requests by time, then expand them before grouping. Input
  // and transport records can straddle either edge, including a test marker.
  const range = `timestamp>=?${until ? ' AND timestamp<?' : ''}`
  const bounds = until ? [cutoff, until] : [cutoff]
  const bounded = cutoff || until
  const candidates = `request_id IN (SELECT request_id FROM events WHERE ${range} AND request_id<>'')
    OR id IN (SELECT id FROM events WHERE ${range} AND nullif(request_id,'') IS NULL)`
  const query = grouped(bounded ? `id<=? AND (${candidates})` : 'id<=?')
  const args = bounded ? [through, ...bounds, ...bounds] : [through]
  for (const entry of database()
    .prepare(query)
    .iterate(...args)) {
    const group = entry as Group
    if (group.timestamp < cutoff) break
    if (until && group.timestamp >= until) continue
    yield describe(group)
  }
}

function detailReader() {
  const raw = database().prepare('SELECT * FROM events WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id')
  const anchors = {
    mcp: database().prepare(
      `SELECT min(id) AS id FROM events WHERE ${mcpRequests} AND json_extract(request_meta,'$.session')=? AND lure_id IS ?`,
    ),
    llm: database().prepare(
      `SELECT min(id) AS id FROM events WHERE ${llmRequests} AND json_extract(request_meta,'$.session')=? AND lure_id IS ?`,
    ),
  }
  return (row: RequestRecord) => {
    const kind = row.lure === 'mcp' ? 'mcp' : row.lure === 'openai' ? 'llm' : null
    const first = kind && row.facts.session ? anchors[kind].get(row.facts.session, row.lureId)?.id : null
    const events = raw.all(JSON.stringify(row.events.map((e) => e.id))) as (Event & { request_meta: string | null })[]
    return { ...row, events, sessionKey: first ? `${kind}-${first}` : null }
  }
}
function decoyTrail(row: RequestRecord) {
  const db = database()
  const parent = row.facts.decoy?.parentRequestId
  const previous =
    parent &&
    db
      .prepare(`SELECT 1 FROM events WHERE request_id=? AND lure_id IS ?
    AND operation='http_request' AND http_outcome='finished'`)
      .get(parent, row.lureId)
  const next =
    row.facts.decoyOffered && row.requestId
      ? db
          .prepare(`SELECT id, request_id AS request, json_extract(request_meta,'$.decoy.stage') AS stage
        FROM events WHERE operation='http_request' AND (${decoyParent})=?
        AND lure_id IS ? AND http_outcome='finished' ORDER BY id DESC LIMIT 10`)
          .all(row.requestId, row.lureId)
      : []
  return {
    previous: previous ? parent : null,
    next: next.map(({ id, request, stage }) => ({
      event: Number(id),
      request: String(request),
      label: decoyStages[stage as keyof typeof decoyStages],
    })),
  }
}
export type RequestDetail = ReturnType<ReturnType<typeof detailReader>> & { decoyTrail?: ReturnType<typeof decoyTrail> }
// A limit may cut through a request. Group only the selected IDs, then use
// the same raw JSON shape as Events, without expanding to its other records.
export function* exportSelected(ids: number[]) {
  const db = database()
  const groups = db
    .prepare(`SELECT json_group_array(id) AS ids,count(*) AS n FROM events WHERE id IN (SELECT value FROM json_each(?))
    GROUP BY coalesce(nullif(request_id,''),'event-'||id) ORDER BY max(timestamp) DESC,max(id) DESC`)
    .all(JSON.stringify(ids))
  if (groups.reduce((sum, group) => sum + Number(group.n), 0) !== ids.length)
    throw new Error('Events changed during export')
  const query = db.prepare(grouped('id IN (SELECT value FROM json_each(?))', true))
  const detail = detailReader()
  for (const group of groups) {
    const row = query.get(group.ids) as Group | undefined
    if (!row) throw new Error('Events changed during export')
    const full = detail(describe(row))
    if (full.events.length !== group.n) throw new Error('Events changed during export')
    yield full
  }
}
export function sessionRequests(session: string, page: number, anchor: number) {
  const where = `lure='mcp' AND request_id IN (SELECT request_id FROM events WHERE ${mcpRequests}
    AND json_extract(request_meta,'$.session')=? AND lure_id IS (SELECT lure_id FROM events WHERE id=?) ORDER BY timestamp DESC,id DESC LIMIT 50 OFFSET ?)`
  return database()
    .prepare(grouped(where))
    .all(session, anchor, (page - 1) * 50)
    .map((entry) => {
      const { firstId, method, result, status, rpcError, timestamp, bytesIn, bytesOut, duration } = describe(
        entry as Group,
      )
      return { firstId, method, result, status, rpcError, timestamp, bytesIn, bytesOut, duration }
    })
}
export type RequestRow = Omit<RequestRecord, 'facts' | 'events'> & ReturnType<typeof interval>

export function queryRequestDetail(filters: RequestSearch, now = Date.now()) {
  return readTransaction(database(), () => readRequestDetail(filters, now))
}

function readRequestDetail(filters: RequestSearch, now: number): RequestDetail | null {
  const db = database()
  let key = filters.request
  if (!key && filters.event) {
    const event = db.prepare('SELECT request_id FROM events WHERE id=?').get(filters.event)
    if (!event) return null
    key = String(event.request_id || `event-${filters.event}`)
  }
  if (!key) return null
  // Use the request index or the legacy row's primary key, never the list scan.
  const legacyId = /^event-(\d+)$/.exec(key)?.[1]
  const group = db
    .prepare(grouped("request_id=? OR (id=? AND nullif(request_id,'') IS NULL)"))
    .get(key, Number(legacyId ?? 0)) as Group | undefined
  if (!group || group.timestamp < cutoffTime(filters, now)) return null
  const row = describe(group)
  if (!requestMatcher(filters)(row)) return null
  return { ...detailReader()(row), decoyTrail: decoyTrail(row) }
}

// Keep only numeric event IDs, never captured content. Eviction just costs another scan.
type Snapshot = { ids: Float64Array; starts: Uint32Array }
const snapshots = new Map<string, Snapshot>()

function readPage(snapshot: Snapshot, offset: number, limit: number) {
  const { ids, starts } = snapshot
  const end = Math.min(limit + 1, starts.length - 1)
  const pageIds = Array.from(ids.subarray(starts[offset], starts[end]))
  const groups = database()
    .prepare(grouped('id IN (SELECT value FROM json_each(?))'))
    .all(JSON.stringify(pageIds)) as Group[]
  // Retention can remove part of a group between pages. Recompute against live data then.
  const records = groups.map(describe)
  if (records.reduce((n, r) => n + r.events.length, 0) !== pageIds.length) return
  return records.slice(0, limit - offset).map(({ events, facts, ...row }, i) => ({
    ...row,
    ...interval(row.timestamp, records[i + 1]?.timestamp),
  }))
}

export function queryRequests(
  filters: RequestSearch,
  now = Date.now(),
  cursor?: { offset: number; through: number },
  countOnly = false,
) {
  const through = cursor?.through ?? Number(database().prepare('SELECT max(id) as id FROM events').get()?.id ?? 0)
  const offset = cursor?.offset ?? 0
  const rows: RequestRow[] = []
  const methods = new Set<string>()
  const statuses = new Set<string>(['200', '404', 'rpc'])
  const days: Record<string, number> = {}
  const same: { peer?: string; route?: string; session?: string } = {}
  let count = 0
  let rawCount = 0
  const limit = offset + (filters.pages ?? 1) * 50
  // Search terms and method names can contain sensitive text.
  const key = createHash('sha256')
    .update(
      JSON.stringify([
        through,
        now,
        filters.lure,
        filters.lureId,
        filters.session,
        filters.method,
        filters.status,
        filters.lures,
        filters.lureIds,
        filters.methods,
        filters.statuses,
        filters.window,
        filters.q,
        filters.peer,
        filters.from,
        filters.until,
        filters.experiments,
        filters.measure,
        filters.group,
        filters.value,
        filters.linked,
      ]),
    )
    .digest('hex')
  const snapshot = offset > 0 && !filters.experiments && snapshots.get(key)
  if (snapshot && offset < snapshot.starts.length - 1) {
    const page = readPage(snapshot, offset, limit)
    if (page) return { rows: page, count: snapshot.starts.length - 1, now, through, offset }
  }
  const ids: number[] = []
  const starts: number[] = []
  const lureOptions = new Map<string, { value: string; label: string; protocol: string }>()
  if (!countOnly && !cursor) {
    for (const { id, name, kind } of database().prepare('SELECT id,name,kind FROM lures ORDER BY rowid').all()) {
      lureOptions.set(String(id), { value: String(id), label: String(name), protocol: family(kind as Kind) })
    }
    lureOptions.set('unmatched', { value: 'unmatched', label: 'Unmatched', protocol: 'unmatched' })
  }
  let inWindow = 0
  const context = evidenceContext(filters)
  const matches = requestMatcher(filters, context)
  for (const row of scan(filters, now, through)) {
    inWindow++
    if (countOnly) {
      if (matches(row)) count++
      continue
    }
    // Keep deleted lures with retained requests selectable, even when another lure is selected.
    const id = row.lureId ?? row.lure
    if (!cursor && !lureOptions.has(id)) lureOptions.set(id, { value: id, label: row.label ?? id, protocol: row.lure })
    methods.add(row.method)
    statuses.add(statusKey(row))
    if (!matches(row)) continue
    const day = row.timestamp.slice(0, 10)
    days[day] = (days[day] ?? 0) + 1
    for (const key of ['peer', 'route', 'session'] as const) {
      if (!count) same[key] = row[key]
      else if (same[key] !== row[key]) delete same[key]
    }
    const previous = rows.at(-1)
    if (previous && count <= limit) Object.assign(previous, interval(previous.timestamp, row.timestamp))
    count++
    rawCount += row.events.length
    if (rawCount <= maxRetainedEvents) {
      starts.push(ids.length)
      for (const event of row.events) ids.push(event.id)
    }
    if (count > offset && count <= limit) {
      const { events, facts, ...summary } = row
      if (filters.experiments === 'include' && context.runs) {
        const ids = runIds(row, context.runs)
        if (ids.length)
          summary.result = `Experiment ${ids.map((i) => `R-${String(i).padStart(3, '0')}`).join(', ')} · ${summary.result}`
      }
      rows.push({ ...summary, since: null, pause: null })
    }
  }
  if (!countOnly && count > limit && rawCount <= maxRetainedEvents) {
    starts.push(ids.length)
    snapshots.set(key, { ids: Float64Array.from(ids), starts: Uint32Array.from(starts) })
    if (snapshots.size > 4) snapshots.delete(snapshots.keys().next().value as string)
  }
  return {
    relaxed:
      !cursor && !countOnly && !count && activeFilters(filters).length
        ? relax(filters, now, through, context)
        : undefined,
    eventCount: inWindow,
    rows,
    days,
    count,
    rawCount,
    same,
    methods: [...methods].sort(),
    lureOptions: [...lureOptions.values()],
    statuses: [...statuses].sort(),
    now,
    through,
    offset,
  }
}

export function* exportRequests(
  filters: RequestSearch,
  raw: boolean,
  now = Date.now(),
  through = Number.MAX_SAFE_INTEGER,
) {
  // Finish the SQLite scan before yielding to a slow download; never hold a read lock across pulls.
  // The ID snapshot needs about 1.2 MB, independent of evidence and header sizes.
  const ids = new Float64Array(maxRetainedEvents)
  const starts = new Uint32Array(maxRetainedEvents + 1)
  let count = 0
  let used = 0
  const matches = requestMatcher(filters)
  for (const row of scan(filters, now, through)) {
    if (!matches(row)) continue
    if (used + row.events.length > ids.length) throw new Error('Export exceeds retention limit')
    for (const event of row.events) ids[used++] = event.id
    starts[++count] = used
  }
  const query = database().prepare(grouped('id IN (SELECT value FROM json_each(?))'))
  const detail = raw ? detailReader() : undefined
  for (let offset = 0; offset < count; offset += 50) {
    const end = Math.min(offset + 50, count)
    const batch = Array.from(ids.subarray(starts[offset], starts[end]))
    const sizes = new Map<number, number>()
    for (let i = offset; i < end; i++) sizes.set(ids[starts[i]], starts[i + 1] - starts[i])
    for (const entry of query.all(JSON.stringify(batch))) {
      const row = describe(entry as Group)
      const { events, ...request } = row
      if (sizes.get(events[0].id) !== events.length) continue
      if (!detail) yield request
      else {
        const full = detail(row)
        if (full.events.length === events.length) yield full
      }
    }
  }
}
