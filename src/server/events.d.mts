import type { DatabaseSync } from 'node:sqlite'
import type { Change, Limits, Review, reviewChange, storageReport } from './retention-store'

export function database(): DatabaseSync
export function writeTransaction<T>(fn: (db: DatabaseSync) => T): T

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
  request_id: string | null
  visitor_field: string | null
  stored_bytes: number | null
  dropped_string_bytes: number | null
  dropped_json_bytes: number | null
  depth_limited: number | null
}

export type EventSummary = Omit<Event, 'evidence'> & { sessionId: string | null }
export type EventEvidence = Pick<Event, 'id' | 'timestamp' | 'lure' | 'capture_status' | 'evidence'>
export type DeletionSnapshot = Omit<Review, 'removed' | 'removedRuns'>

export function listEvents(): Event[]
export function exportEvents(filter: { lure?: string; conversation?: string }): Generator<Event>
export type HttpSession = {
  state: 'Active' | 'Completed' | 'Expired' | 'Unknown'
  correlation: string
  matchedPeer: string | null
  source: string
  sources: number
  firstActivity: string
  lastActivity: string
  messages: number
}
export function querySessions(options?: { page?: number; q?: string }): { sessions: HttpSession[]; hasMore: boolean }
export function queryConversation(
  correlation: string,
  page?: number,
): {
  messages: (EventEvidence & { source: string })[]
  state: HttpSession['state']
  hasMore: boolean
}
export function queryEvents(options?: {
  lure?: string | null
  before?: number | null
  after?: number | null
  event?: number | null
}): {
  events: EventSummary[]
  total: number
  matching: number
  hasNewer: boolean
  hasOlder: boolean
  selected: EventSummary | null
  related: EventEvidence[]
}
export function countEvents(): number
export function listenerStatus(instance: string): {
  address: string
  started: number
  seen: number
  last_error: string | null
  fresh: boolean
  uptime: number
} | null
export function lureActivity(): {
  lure: string
  events: number
  requests: number
  interactions: number
  latest: string
}[]
export function getRetentionPolicy(): Limits & { content: boolean }
export function getStorage(): ReturnType<typeof storageReport>
export function changeRetention(change: Change, expected?: Review): ReturnType<typeof reviewChange>
export class EventsChangedError extends Error {}
export function getDeletionSnapshot(): DeletionSnapshot
export function deleteEvents(id: number): void
export function deleteEvents(id: null, expectedSnapshot: DeletionSnapshot): void
