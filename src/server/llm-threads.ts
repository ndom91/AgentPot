import { createHash, randomUUID } from 'node:crypto'
import { lures } from '../lib/lures.ts'
import { database } from './database.ts'

// Chat completions carry no session ID. A follow-up resends the earlier history plus our reply, so hashing that
// history links turns without storing any message text. These links are inferred, never visitor-asserted.
type Message = { role: string; content: string | unknown[] }
export type ThreadKeys = { parentKey: string | null; selfKey: string; systemKey: string | null }
export type Thread = { session: string; turn: number }
export type Linker = (keys: ThreadKeys) => Thread

export function messageText(content: Message['content']) {
  if (typeof content === 'string') return content.trim()
  return content
    .map((part) => {
      if (part && typeof part === 'object' && 'type' in part) {
        if (part.type === 'text' && 'text' in part && typeof part.text === 'string') return part.text.trim()
        return `[${String(part.type)}]`
      }
      return typeof part === 'string' ? part.trim() : '[part]'
    })
    .join('\n')
}

function hash(messages: Message[]) {
  return createHash('sha256')
    .update(JSON.stringify(messages.map((m) => [m.role, messageText(m.content)])))
    .digest('hex')
}

export function isSystemRole(role: unknown) {
  return role === 'system' || role === 'developer'
}

export function threadKeys(messages: Message[], reply: string): ThreadKeys {
  let last = messages.length - 1
  while (last >= 0 && messages[last].role !== 'assistant') last--
  const system = messages.filter((m) => isSystemRole(m.role))
  return {
    parentKey: last < 0 ? null : hash(messages.slice(0, last + 1)),
    selfKey: hash([...messages, { role: 'assistant', content: reply }]),
    systemKey: system.length ? hash(system) : null,
  }
}

// Recent links stay in memory so a fast follow-up never waits on the request row, which is only written when the
// response finishes and is queued during compaction. SQLite covers restarts.
const recent = new Map<string, Thread & { lureId: string; at: number }>()
const recentLimit = 1000

export function forgetThreads() {
  recent.clear()
}

export function threadLinker(lureId: string, now = Date.now()): Linker {
  const since = now - lures.agent.idleMinutes * 60000
  return ({ parentKey, selfKey }) => {
    let parent: Thread | undefined
    if (parentKey) {
      const cached = recent.get(parentKey)
      if (cached && cached.lureId === lureId && cached.at > since) parent = cached
      else {
        const row = database()
          .prepare(`SELECT json_extract(request_meta,'$.session') AS session,json_extract(request_meta,'$.turn') AS turn
          FROM events WHERE lure='openai' AND operation='http_request' AND json_extract(request_meta,'$.threadKey')=?
          AND lure_id=? AND timestamp>? ORDER BY id DESC LIMIT 1`)
          .get(parentKey, lureId, new Date(since).toISOString())
        if (typeof row?.session === 'string') parent = { session: row.session, turn: Number(row.turn) || 1 }
      }
    }
    const thread = parent ? { session: parent.session, turn: parent.turn + 1 } : { session: randomUUID(), turn: 1 }
    recent.delete(selfKey)
    if (recent.size >= recentLimit) recent.delete(recent.keys().next().value as string)
    recent.set(selfKey, { ...thread, lureId, at: now })
    return thread
  }
}
