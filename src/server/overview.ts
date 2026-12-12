import { database, sessionMessages } from './database.ts'

// Count events with a captured input, excluding empty conversation openers.
const input = `CASE WHEN visitor_field IS NOT NULL AND json_valid(evidence) THEN
  CASE visitor_field
    WHEN 'visitor_message' THEN length(json_extract(evidence, '$.visitor_message')) > 0
    WHEN 'messages' THEN json_array_length(evidence, '$.messages') > 0
    WHEN 'arguments' THEN json_type(evidence, '$.arguments') = 'object'
  END END`

export function queryOverview(days: 1 | 7 | 30, now = new Date()) {
  const db = database()
  const midnight = new Date(now).setUTCHours(0, 0, 0, 0)
  const dates = Array.from({ length: days }, (_, i) =>
    new Date(midnight - (days - i - 1) * 86400000).toISOString().slice(0, 10),
  )
  const start = `${dates[0]}T00:00:00.000Z`
  const end = now.toISOString()
  const today = end.slice(0, 10)
  const series = {
    agent: dates.map(() => 0),
    openai: dates.map(() => 0),
    mcp: dates.map(() => 0),
    unmatched: dates.map(() => 0),
  }
  const daily = db
    .prepare(`SELECT substr(timestamp,1,10) AS day, lure, count(*) AS events,
    count(*) FILTER (WHERE ${input}) AS inputs FROM events WHERE timestamp BETWEEN ? AND ?
    GROUP BY day, lure`)
    .all(start, end)
  let events = 0
  let eventsToday = 0
  let inputs = 0
  for (const row of daily) {
    const key = row.lure === 'agent' || row.lure === 'openai' || row.lure === 'mcp' ? row.lure : 'unmatched'
    series[key][dates.indexOf(String(row.day))] += Number(row.events)
    events += Number(row.events)
    if (row.day === today) eventsToday += Number(row.events)
    inputs += Number(row.inputs)
  }

  // Keep the true retained start even when a session crosses the window boundary.
  const sessions = db
    .prepare(`SELECT correlation, min(timestamp) AS started,
    count(*) FILTER (WHERE timestamp >= ?1) AS messages,
    count(*) FILTER (WHERE timestamp >= ?1 AND (${input})) AS inputs,
    max(EXISTS(SELECT 1 FROM evaluation_links WHERE event_id=events.id)) AS fromRun
    FROM events WHERE ${sessionMessages} AND timestamp <= ?2
    GROUP BY correlation HAVING max(timestamp) >= ?1
    ORDER BY max(timestamp) DESC, max(id) DESC`)
    .all({ '?1': start, '?2': end }) as {
    correlation: string
    started: string
    messages: number
    inputs: number
    fromRun: number
  }[]
  const rejected = `operation='http_request' AND http_status BETWEEN 400 AND 599 AND timestamp BETWEEN ? AND ?`
  const statuses = db
    .prepare(`SELECT http_status AS status, count(*) AS n FROM events WHERE ${rejected}
    GROUP BY http_status ORDER BY n DESC, status`)
    .all(start, end) as { status: number; n: number }[]
  const recent = db
    .prepare(`SELECT id, timestamp, lure, http_method AS method, http_path AS path, http_status AS status
    FROM events WHERE ${rejected} ORDER BY timestamp DESC, id DESC LIMIT 5`)
    .all(start, end) as {
    id: number
    timestamp: string
    lure: string
    method: string | null
    path: string | null
    status: number
  }[]
  return {
    dates,
    series,
    events,
    eventsToday,
    inputs,
    sessions: sessions.length,
    startedToday: sessions.filter((s) => s.started.startsWith(today)).length,
    fromRuns: sessions.filter((s) => s.fromRun).length,
    withInputs: sessions.filter((s) => s.inputs > 0).length,
    latest: sessions.slice(0, 5),
    rejected: statuses.reduce((sum, row) => sum + row.n, 0),
    statuses,
    recent,
  }
}
