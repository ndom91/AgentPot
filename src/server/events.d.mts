export type Event = {
  id: number
  timestamp: string
  lure: string
  operation: string
  source: string
  correlation: string | null
  detail: string
  evidence: string | null
  capture_status: string
  http_method: string | null
  http_path: string | null
  http_status: number | null
  request_bytes: number | null
  response_bytes: number | null
  duration_ms: number | null
  http_outcome: string | null
}

export function listEvents(): Event[]
export function queryEvents(options?: { lure?: string | null; before?: number | null; after?: number | null }): {
  events: Event[]
  total: number
  matching: number
  hasNewer: boolean
  hasOlder: boolean
}
export function countEvents(): number
export function getRetentionPolicy(): { days: number; maxEvents: number }
export function deleteEvents(id: number | null, expectedCount?: number): void
