import type { DatabaseSync } from 'node:sqlite'
import type { CaptureMode } from '../lib/retention.ts'

// The insert is built from these groups. A column outside the schema is never written.
export const storedFields = [
  {
    category: 'HTTP requests',
    fields: 'Time, peer address, method, recognized path, status, outcome, duration, body sizes',
    columns: [
      'timestamp',
      'source',
      'http_method',
      'http_path',
      'http_status',
      'http_outcome',
      'duration_ms',
      'request_bytes',
      'response_bytes',
    ],
    metadata: true,
    content: true,
  },
  {
    category: 'Interactions',
    fields: 'Lure, operation, request ID, conversation or completion ID, detail, capture status',
    columns: ['lure', 'lure_id', 'lure_name', 'operation', 'request_id', 'correlation', 'detail', 'capture_status'],
    metadata: true,
    content: true,
  },
  {
    category: 'Visitor metadata',
    fields:
      'Selected browser, content, transport and MCP headers; protocol fields, including requested MCP resource URIs and prompt names; country derived from peer address',
    columns: ['request_meta'],
    metadata: true,
    content: true,
  },
  {
    category: 'Captured content',
    fields:
      'Visitor messages, model prompts, MCP tool arguments, synthetic responses, truncation details and derived mentions',
    columns: [
      'evidence',
      'visitor_field',
      'stored_bytes',
      'dropped_string_bytes',
      'dropped_json_bytes',
      'depth_limited',
    ],
    metadata: false,
    content: true,
  },
  {
    category: 'Never stored',
    fields: 'Other headers, query strings, unrecognized paths',
    columns: [],
    metadata: false,
    content: false,
  },
] as const

export function captureColumns(mode: CaptureMode) {
  return storedFields.flatMap((group) => (group[mode] ? [...group.columns] : []))
}

export function captureMode(db: DatabaseSync): CaptureMode {
  const saved = db.prepare('SELECT captureMode FROM retention').get()?.captureMode
  return (saved ?? process.env.AGENTPOT_CAPTURE) === 'metadata' ? 'metadata' : 'content'
}

export function visitorInput(field: string, evidence: string) {
  return `CASE WHEN ${field} IS NOT NULL AND json_valid(${evidence})
    THEN CASE ${field}
      WHEN 'visitor_message' THEN length(json_extract(${evidence},'$.visitor_message'))>0
      WHEN 'messages' THEN json_array_length(${evidence},'$.messages')>0
      WHEN 'arguments' THEN json_type(${evidence},'$.arguments')='object'
    END END`
}
