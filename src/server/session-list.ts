import { lures } from '../lib/lures'
import type { SessionSearch } from '../lib/sessions'
import { toolArguments } from './conversation-detail'
import { type HttpSession, querySessions, windowStart } from './conversations'
import { database, llmRequests, mcpRequests, sessionMessages } from './database'
import { messageText } from './llm-threads'
import { httpPreview } from './overview-interaction'
import { eventsWithoutSession } from './requests'

const widerWindow = { '24h': '7d', '7d': '30d', '30d': undefined } as const
type Tab = { id: string; name: string; kind: string; count: number }

function http(row: HttpSession) {
  const { script, text, mentions, capture } = httpPreview(row.correlation, 0, 200)
  const answered = script.filter((s) => s.status === 'answered')
  const asked = script.find((s) => s.status === 'asked')
  const range = answered.length > 1 && answered.every((s, i) => s.id === `q${i + 1}`)
  const progressSummary = [
    range ? `answered q1–${answered.at(-1)?.id}` : answered.map((s) => `${s.id} answered`).join(' · '),
    asked && (range ? `no reply to ${asked.id}` : `${asked.id} no reply`),
  ]
    .filter(Boolean)
    .join(' · ')
  const meta = database()
    .prepare(`SELECT
    max(h.timestamp) AS sent, count(DISTINCT json_extract(h.request_meta,'$.headers.User-Agent')) AS agents,
    count(json_extract(h.request_meta,'$.headers.User-Agent')) AS known,
    json_extract(h.request_meta,'$.headers.User-Agent') AS agent, min(m.id) AS first,
    c.expires, json_extract(c.script_json,'$.idleMinutes') AS idle
    FROM (SELECT * FROM events WHERE ${sessionMessages} AND correlation=?) m
    LEFT JOIN events h ON h.request_id=nullif(m.request_id,'') AND h.operation='http_request' AND h.lure='agent'
    LEFT JOIN conversations c ON c.conversation_id=m.correlation`)
    .get(row.correlation)
  const idleMinutes = Number(meta?.idle ?? lures.agent.idleMinutes)
  const lastActivityAt = new Date(
    Math.max(Date.parse(row.lastActivity), meta?.sent ? Date.parse(String(meta.sent)) : 0),
  ).toISOString()
  const state = row.state === 'Active' ? 'Open' : row.state === 'Completed' ? 'Closed' : row.state
  return {
    kind: 'http' as const,
    firstInput: { text, mentions, capture },
    steps: script,
    progressSummary: progressSummary || 'No question recorded',
    messages: row.messages,
    state,
    idleMinutes,
    lastActivityAt,
    expiresAt: meta?.expires == null ? null : Number(meta.expires) || Date.parse(lastActivityAt) + idleMinutes * 60000,
    userAgent: meta?.agent ? String(meta.agent) : null,
    sameAgent: meta?.agents === 1 && meta.known === row.messages,
  }
}

type Call = {
  id: number
  method: string
  tool: string | null
  status: number | null
  error: number | null
  agent: string | null
  client: string | null
  version: string | null
  interaction: number | null
  advertised: string | null
}

function mcpReader(now: number) {
  const db = database()
  const history = db.prepare(`SELECT h.id,h.http_status AS status,
    coalesce(json_extract(h.request_meta,'$.rpcMethod'),r.detail,h.http_method,'—') AS method,
    json_extract(h.request_meta,'$.requestedTool') AS tool,json_extract(h.request_meta,'$.rpcError') AS error,
    json_extract(h.request_meta,'$.headers.User-Agent') AS agent,
    json_extract(h.request_meta,'$.client') AS client,json_extract(h.request_meta,'$.clientVersion') AS version,
    json_extract(h.request_meta,'$.tools') AS advertised,
    t.id AS interaction
    FROM (SELECT * FROM events WHERE ${mcpRequests} AND json_extract(request_meta,'$.session')=? AND lure_id IS ?) h
    LEFT JOIN events r ON r.request_id=nullif(h.request_id,'') AND r.operation='request'
    LEFT JOIN events t ON t.request_id=nullif(h.request_id,'') AND t.operation='tool_call'
    ORDER BY h.timestamp,h.id`)
  const inputQuery = db.prepare(`SELECT ${toolArguments} AS args FROM events WHERE id=?`)
  return (row: HttpSession) => {
    const calls = history.all(row.correlation, row.instance) as Call[]
    const first = calls.find((c) => c.method === 'tools/call')
    const init = calls.find((c) => c.client)
    const args = first?.interaction ? inputQuery.get(first.interaction)?.args : null
    const input = first ? ['tools/call', first.tool, args].filter(Boolean).join(' ') : (calls.at(-1)?.method ?? '—')
    let advertised: string[] | undefined
    const steps = calls.slice(0, 50).map((c) => {
      if (c.advertised) advertised = JSON.parse(c.advertised)
      return {
        id: String(c.id),
        method: c.method,
        tool: c.tool,
        code: c.status,
        error: c.error,
        notAdvertised: !!(c.tool && !c.interaction && advertised && !advertised.includes(c.tool)),
        status: c.error != null || (c.status ?? 0) >= 400 ? 'error' : c.interaction ? 'interaction' : 'call',
      }
    })
    const idleMinutes = lures.agent.idleMinutes
    const expiresAt = Date.parse(row.lastActivity) + idleMinutes * 60000
    const userAgent = calls[0]?.agent ?? null
    return {
      kind: 'mcp' as const,
      firstInput: { text: Array.from(input).slice(0, 200).join(''), mentions: [], capture: 'metadata-only' },
      called: !!first,
      calls: row.messages,
      steps,
      client: init ? [init.client, init.version].filter(Boolean).join(' ') : null,
      clientSent: calls.some((c) => c.method !== 'initialize'),
      progressSummary: steps
        .slice(0, 6)
        .map((c) => [c.status === 'error' && (c.error ?? c.code), c.tool || c.method].filter(Boolean).join(' '))
        .join(' · '),
      userAgent,
      sameAgent: calls.every((c) => c.agent === userAgent),
      state: expiresAt > now ? 'Open' : 'Expired',
      lastActivityAt: row.lastActivity,
      idleMinutes,
      expiresAt,
    }
  }
}

type Completion = {
  id: number
  status: number | null
  outcome: string | null
  detail: string | null
  agent: string | null
  model: string | null
  systemKey: string | null
  input: string | null
  capture: string | null
}

function inputText(raw: string | null) {
  if (raw === null) return null
  if (!raw.startsWith('[')) return raw
  try {
    return messageText(JSON.parse(raw))
  } catch {
    return raw
  }
}

function llmReader(now: number) {
  const db = database()
  // Read only the last user message of each turn, never the full captured history.
  const history =
    db.prepare(`SELECT h.id,h.http_status AS status,h.http_outcome AS outcome,c.detail,c.capture_status AS capture,
    json_extract(h.request_meta,'$.headers.User-Agent') AS agent,json_extract(h.request_meta,'$.model') AS model,
    json_extract(h.request_meta,'$.systemKey') AS systemKey,
    CASE WHEN json_valid(c.evidence) THEN (SELECT substr(CAST(json_extract(value,'$.content') AS TEXT),1,2000)
      FROM json_each(c.evidence,'$.messages') WHERE CASE WHEN type='object' THEN json_extract(value,'$.role') END='user' ORDER BY key DESC LIMIT 1) END AS input
    FROM (SELECT * FROM events WHERE ${llmRequests} AND json_extract(request_meta,'$.session')=? AND lure_id IS ?) h
    LEFT JOIN events c ON c.request_id=nullif(h.request_id,'') AND c.operation='chat_completion' AND c.lure='openai'
    ORDER BY h.timestamp,h.id LIMIT 50`)
  return (row: HttpSession) => {
    const turns = history.all(row.correlation, row.instance) as Completion[]
    const first = turns[0]
    const text = inputText(first?.input ?? null)
    const streaming = turns.some((t) => t.detail === 'streaming')
    const steps = turns.map((t) => ({
      id: String(t.id),
      code: t.status,
      streaming: t.detail === 'streaming',
      status: t.outcome === 'aborted' || (t.status ?? 0) >= 400 ? 'error' : 'interaction',
    }))
    const idleMinutes = lures.agent.idleMinutes
    const expiresAt = Date.parse(row.lastActivity) + idleMinutes * 60000
    const userAgent = first?.agent ?? null
    const model = first?.model ?? null
    return {
      kind: 'openai' as const,
      firstInput: {
        text: text === null ? null : Array.from(text).slice(0, 200).join(''),
        mentions: [],
        capture: first?.capture ?? 'metadata-only',
      },
      turns: row.messages,
      steps,
      model,
      systemFingerprint: first?.systemKey ? first.systemKey.slice(0, 8) : null,
      // Linked by matching resent history. The visitor never sent a session ID.
      inferred: true as const,
      progressSummary: [`${row.messages} ${row.messages === 1 ? 'turn' : 'turns'}`, streaming && 'streaming', model]
        .filter(Boolean)
        .join(' · '),
      userAgent,
      sameAgent: turns.every((t) => t.agent === userAgent),
      state: expiresAt > now ? 'Open' : 'Expired',
      lastActivityAt: row.lastActivity,
      idleMinutes,
      expiresAt,
    }
  }
}

export function sessionPage({ window = '7d', page = 1, q, state, lure }: SessionSearch, now = Date.now()) {
  const next = widerWindow[window]
  const from = windowStart(window, now)
  const wider = next ? windowStart(next, now) : from
  const { sessions: rows, hasMore, totals } = querySessions({ page, q, state, lureId: lure, from, wider, now })
  const tabs = database()
    .prepare("SELECT id,name,kind,0 AS count FROM lures ORDER BY kind NOT IN ('http','mcp','openai'),rowid")
    .all() as Tab[]
  for (const t of totals) {
    const tab = tabs.find((l) => l.id === t.id)
    if (tab) tab.count = t.n
    else if (t.n)
      tabs.push({
        id: t.id,
        name: t.label ?? lures[t.lure].name,
        kind: t.lure === 'agent' ? 'http' : t.lure,
        count: t.n,
      })
  }
  const mcp = mcpReader(now)
  const llm = llmReader(now)
  const sessions = rows.map((row) => {
    const info = row.lure === 'agent' ? http(row) : row.lure === 'mcp' ? mcp(row) : llm(row)
    const id = row.instance ?? row.lure
    const name = row.label ?? tabs.find((t) => t.id === id)?.name ?? lures[row.lure].name
    return {
      ...info,
      id: row.correlation,
      key: row.key,
      shortId: Array.from(row.correlation).slice(0, 8).join(''),
      lure: { id, name, kind: info.kind },
      peer: row.matchedPeer ?? row.source,
      sources: row.sources,
      startedAt: row.firstActivity,
      activeMs: Date.parse(info.lastActivityAt) - Date.parse(row.firstActivity),
      idleSince: Date.parse(info.lastActivityAt),
    }
  })
  const selected = totals.filter((t) => !lure || lure === t.id)
  const short = page === 1 && !q && sessions.length > 0 && sessions.length < 8
  return {
    sessions,
    hasMore,
    countsByLure: tabs,
    now,
    wider: selected.some((t) => t.wider > t.n) ? next : undefined,
    unsessioned: short ? eventsWithoutSession(from, new Date(now).toISOString()) : undefined,
  }
}
