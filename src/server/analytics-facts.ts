import type { RequestSearch } from '../lib/requests'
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
export function evidenceFilter(filters: RequestSearch) {
  const runs = annotations(),
    legacy = legacyFacts(),
    earlier = new Set<string>()
  if (filters.measure === 'returning' && filters.from) {
    const query =
      database().prepare(`SELECT DISTINCT source FROM events e WHERE timestamp<? AND operation='http_request'
      AND (? IS NULL OR lure=?) AND (? IS NULL OR lure_id=?) AND NOT EXISTS
      (SELECT 1 FROM events t LEFT JOIN evaluation_links l ON l.event_id=t.id WHERE t.request_id=e.request_id
      AND (t.correlation GLOB 'test_*' OR (? AND l.run_id IS NOT NULL)))`)
    for (const r of query.all(
      filters.from,
      filters.lure ?? null,
      filters.lure ?? null,
      filters.lureId ?? null,
      filters.lureId ?? null,
      Number(filters.experiments !== 'include'),
    ))
      earlier.add(String(r.source))
  }
  return (r: RequestRecord) => {
    const ids = runIds(r, runs)
    if (ids.length && filters.experiments === 'exclude') return false
    if (ids.length)
      r.result = `Experiment ${ids.map((i) => `R-${String(i).padStart(3, '0')}`).join(', ')} · ${r.result}`
    if (filters.measure === 'returning') return r.peer !== 'unknown' && earlier.has(r.peer)
    if (filters.measure === 'errors') return (r.status ?? 0) >= 400
    if (filters.measure === 'interactions') {
      legacy(r)
      return success(r)
    }
    if (filters.group) return labels(r)[filters.group] === filters.value
    if (filters.linked)
      return r.facts.session === filters.linked || r.events.some((e) => e.correlation === filters.linked)
    return true
  }
}
