import type { lureFilters, RequestSearch } from '../lib/requests'
import { visitorInput } from './capture-schema'
import { database } from './database'
import type { RequestRecord } from './requests'

export function annotations() {
  const runs = new Map<number, number[]>()
  for (const { event_id, run_id } of database().prepare('SELECT event_id,run_id FROM evaluation_links').all()) {
    const id = Number(event_id)
    if (!runs.has(id)) runs.set(id, [])
    runs.get(id)?.push(Number(run_id))
  }
  return runs
}
export function runIds(row: RequestRecord, runs: ReturnType<typeof annotations>) {
  return [...new Set(row.events.flatMap((e) => runs.get(e.id) ?? []))]
}
export function success(row: RequestRecord) {
  if (row.status === null || row.status < 200 || row.status >= 300 || row.outcome === 'aborted') return false
  const f = row.facts
  switch (row.lure) {
    case 'agent':
      return row.method === 'message' && !!f.hasMessage
    case 'openai':
      return ['completion', 'chat_completion'].includes(row.method)
    case 'mcp':
      return f.rpcMethod === 'tools/call' && !!f.rpcResult && !f.toolError
    case 'a2a':
      return f.rpcMethod === 'SendMessage' && !!f.rpcResult
    default:
      return false
  }
}
export function labels(r: RequestRecord) {
  const f = r.facts
  return {
    tool: r.events.find((e) => e.operation === 'tool_call')?.detail,
    client: f.client ? [f.client, f.clientVersion].filter(Boolean).join(' ') : f.headers?.['User-Agent'],
    endpoint: r.path,
    status: r.status ? `HTTP ${r.status}` : null,
    rpc: r.rpcError === null ? null : `RPC ${r.rpcError}`,
  }
}
// Older captures lack the small protocol flags now stored in request metadata.
export function legacyFacts() {
  const rows = database().prepare(`SELECT id, json_extract(evidence,'$.visitor_message')<>'' AS hasMessage,
    EXISTS(SELECT 1 FROM json_each(evidence,'$.messages') WHERE type='object' AND json_extract(value,'$.role')='assistant') AS followUp
    FROM events WHERE operation IN ('message','chat_completion') AND json_valid(evidence)`)
  let flags: Map<number, { hasMessage: boolean; followUp: boolean }> | undefined
  return (r: RequestRecord) => {
    if (
      !(
        (r.lure === 'agent' && r.method === 'message' && r.facts.hasMessage === undefined) ||
        (r.method === 'chat_completion' && r.facts.followUp === undefined)
      )
    )
      return
    flags ??= new Map(rows.all().map((x) => [Number(x.id), { hasMessage: !!x.hasMessage, followUp: !!x.followUp }]))
    for (const e of r.events) Object.assign(r.facts, flags.get(e.id))
  }
}
// Empty-state alternatives all inspect the same retained evidence.
export function evidenceContext(filters: RequestSearch) {
  return {
    inputs:
      filters.measure === 'inputs'
        ? new Set(
            database()
              .prepare(`SELECT id FROM events WHERE ${visitorInput('visitor_field', 'evidence')}`)
              .all()
              .map((row) => Number(row.id)),
          )
        : undefined,
    runs: filters.experiments ? annotations() : undefined,
    legacy: filters.measure === 'interactions' ? legacyFacts() : undefined,
  }
}
export function evidenceFilter(
  filters: RequestSearch,
  matchesLure: ReturnType<typeof lureFilters>['matches'],
  { runs, legacy, inputs }: ReturnType<typeof evidenceContext>,
) {
  if (filters.experiments !== 'exclude' && !filters.measure && !filters.linked && !filters.group) return
  const earlier = new Set<string>()
  if (filters.measure === 'returning' && filters.from) {
    const query =
      database().prepare(`SELECT DISTINCT source,lure,lure_id FROM events e WHERE timestamp<? AND operation='http_request'
      AND NOT EXISTS
      (SELECT 1 FROM events t LEFT JOIN evaluation_links l ON l.event_id=t.id WHERE t.request_id=e.request_id
      AND (t.correlation GLOB 'test_*' OR (? AND l.run_id IS NOT NULL)))`)
    for (const r of query.iterate(filters.from, Number(filters.experiments === 'exclude')))
      if (matchesLure(String(r.lure), r.lure_id as string | null)) earlier.add(String(r.source))
  }
  return (r: RequestRecord) => {
    if (filters.experiments === 'exclude' && r.events.some((e) => runs?.has(e.id))) return false
    if (filters.group && labels(r)[filters.group] !== filters.value) return false
    if (filters.linked && r.facts.session !== filters.linked && !r.events.some((e) => e.correlation === filters.linked))
      return false
    if (filters.measure === 'returning' && (r.peer === 'unknown' || !earlier.has(r.peer))) return false
    if (filters.measure === 'errors' && (r.status ?? 0) < 400) return false
    if (filters.measure === 'inputs' && !r.events.some((e) => inputs?.has(e.id))) return false
    if (filters.measure === 'interactions') {
      legacy?.(r)
      if (!success(r)) return false
    }
    return true
  }
}
