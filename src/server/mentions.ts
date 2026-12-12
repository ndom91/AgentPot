import type { DatabaseSync } from 'node:sqlite'

export type Mention = {
  kind: string
  value: string
  count: number
  offsets: [number, number][]
}

// Offsets are UTF-16 indices in the persisted string, not in the original payload.
export function extractMentions(text: string): Mention[] {
  const found = new Map<string, Mention>()
  const blocked = [
    ...Array.from(text.matchAll(/\S+/g)).filter((token) => token[0].includes('@')),
    ...text.matchAll(
      /\[REDACTED\]|\[TRUNCATED[^\]]*\]|(?:\+?\d[\s().-]*){7,}|\b(?:token|secret|password|api[_-]?key)\s*[:=]\s*\S+/gi,
    ),
  ]
  function collect(kind: string, pattern: RegExp) {
    for (const match of text.matchAll(pattern)) {
      const value = match[1] ?? match[0]
      const start = match.index + match[0].lastIndexOf(value)
      const end = start + value.length
      if (blocked.some((b) => start < b.index + b[0].length && end > b.index)) continue
      if (text.startsWith('[TRUNCATED', end)) continue
      const label =
        kind === 'Stated task'
          ? value
              .replace(/^(?:advice|help) (?:on|with) (draft|send|plan|review|check)ing\b/i, '$1')
              .replace(/\ba (?:\d+|one|two|three)-(?:sentence|paragraph|page) /i, 'a ')
          : value
      const key = `${kind}:${label}`
      const item: Mention = found.get(key) ?? { kind, value: label, count: 0, offsets: [] }
      item.count++
      item.offsets.push([start, end])
      found.set(key, item)
    }
  }
  collect('Ticket', /\b[A-Z]{2,6}-\d+\b/g)
  collect('Location', /\b(?:lab|site|room)\s+[a-z0-9][\w-]*\b/gi)
  collect('Device', /\bprinter\b/gi)
  collect('Repository', /(?<![.\w/-])[\w-]+\/[\w.-]+\b(?!\/)/g)
  collect('Host', /\b(?:https?:\/\/)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\b/gi)
  collect('Stated task', /^\s*I (?:need(?: to)?|am trying to)\s+([^.!?\n]{1,240}?)(?=\s+for ticket\b|[.!?\n]|$)/gi)
  return [...found.values()]
}

export function turnMentions(text: string | null, status: string) {
  if (!text || status.includes('redacted')) return '[]'
  let visitor: unknown
  try {
    visitor = JSON.parse(text)?.visitor_message
  } catch {
    // The total evidence cap can truncate the JSON itself.
    return '[]'
  }
  return typeof visitor === 'string' ? JSON.stringify(extractMentions(visitor)) : '[]'
}

export function backfillTurns(store: DatabaseSync) {
  if (store.prepare('SELECT 1 FROM event_schema_migrations WHERE version=8').get()) return
  const rows =
    store.prepare(`SELECT id,detail,evidence,capture_status,lead(id) OVER (PARTITION BY correlation ORDER BY timestamp,id) IS NOT NULL as answered
    FROM events WHERE lure='agent' AND operation='message' AND correlation<>''`)
  const insert = store.prepare(
    'INSERT OR IGNORE INTO conversation_turns(event_id,step,answered,mentions) VALUES (?,?,?,?)',
  )
  for (const row of rows.iterate()) {
    const step = /^question (\d+)$/.exec(String(row.detail))?.[1]
    insert.run(
      row.id,
      step ? `q${step}` : null,
      row.answered,
      turnMentions(row.evidence as string | null, String(row.capture_status)),
    )
  }
  store.exec('INSERT INTO event_schema_migrations VALUES(8)')
}
