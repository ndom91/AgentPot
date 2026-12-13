import type { DatabaseSync } from 'node:sqlite'
import { visibleTraffic } from './database.ts'

export const bucketMs = 6 * 3600000
export function activity(db: DatabaseSync, id: string, now: number) {
  const start = now - 28 * bucketMs
  const buckets = Array<number>(28).fill(0)
  const methods = new Map<string, number>()
  const recent: { id: number; time: string; method: string; status: number | null; session: string | null }[] = []
  const sessions = new Set<string>()
  const reached = new Set<string>()
  const lifetime = db
    .prepare(`SELECT count(*) AS events,max(timestamp) AS last,
    count(DISTINCT nullif(CASE WHEN operation='message' THEN correlation ELSE json_extract(request_meta,'$.session') END,'')) AS retained
    FROM events WHERE lure_id=? AND ${visibleTraffic('events')}`)
    .get(id)
  let requests = 0,
    interactions = 0,
    rejected = 0
  const rows = db.prepare(`SELECT id,operation,timestamp,http_status,request_id,correlation,
 json_extract(request_meta,'$.session') AS session,json_extract(request_meta,'$.rpcMethod') AS rpc,
 json_extract(request_meta,'$.requestedTool') AS tool,http_method,http_path,detail
 FROM events WHERE lure_id=? AND timestamp BETWEEN ? AND ? AND ${visibleTraffic('events')} ORDER BY timestamp DESC,id DESC`)
  const operations = new Map<string, { name: string; conversation: string | null; interaction: boolean }>()
  const http = []
  for (const r of rows.iterate(id, new Date(start).toISOString(), new Date(now).toISOString())) {
    const session = r.operation === 'message' ? r.correlation : r.session
    if (session) sessions.add(String(session))
    if (r.operation === 'http_request') {
      http.push(r)
      continue
    }
    const interaction = ['message', 'chat_completion', 'completion', 'tool_call'].includes(String(r.operation))
    if (interaction) interactions++
    if (r.request_id && (!operations.has(String(r.request_id)) || r.operation === 'request'))
      operations.set(String(r.request_id), {
        name: String(r.operation === 'request' ? r.detail : r.operation),
        conversation: r.operation === 'message' ? String(r.correlation) : null,
        interaction: interaction || !!operations.get(String(r.request_id))?.interaction,
      })
  }
  for (const r of http) {
    const op = operations.get(String(r.request_id))
    const session = r.session ? String(r.session) : (op?.conversation ?? null)
    if (session && op?.interaction) reached.add(session)
    const status = r.http_status as number | null
    const method = String(r.rpc || op?.name || `${r.http_method} ${r.http_path}`)
    requests++
    buckets[Math.min(27, Math.floor((Date.parse(String(r.timestamp)) - start) / bucketMs))]++
    if (status && status >= 400 && status < 500) rejected++
    else methods.set(method, (methods.get(method) ?? 0) + 1)
    if (recent.length < 6)
      recent.push({
        id: Number(r.id),
        time: String(r.timestamp),
        method: r.tool ? `${method} ${r.tool}` : method,
        status,
        session,
      })
  }
  return {
    events: Number(lifetime?.events),
    retained: Number(lifetime?.retained),
    start,
    buckets,
    requests,
    interactions,
    last: lifetime?.last as string | null,
    rejected,
    methods: [...methods].sort((a, b) => b[1] - a[1]),
    sessions: sessions.size,
    reached: reached.size,
    recent,
  }
}
export type Activity = ReturnType<typeof activity>
