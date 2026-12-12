import type { DatabaseSync } from 'node:sqlite'
import { database, writeTransaction } from './database.ts'

type ConversationState = {
  turn: number
  script_version: number
  script_json: string
  expires: number | null
  lure_id: string
}
type Write = (store: DatabaseSync) => number | bigint
type Pending = { write: Write; ref: { id?: number | bigint } }
export type Discovery = number | bigint | Pending['ref']

// Only the decoy process owns this queue. Keep conversation cursors available
// to follow-up requests before the corresponding rows have reached SQLite.
let queue: Pending[] | undefined
let dropped = 0
export const cursors = new Map<string, ConversationState>()

export function pauseWrites() {
  if (queue) throw new Error('Already compacting')
  queue = []
  dropped = 0
}

export function writesPaused() {
  return !!queue
}

export function captureTransaction<T>(fn: (store: DatabaseSync) => T) {
  return queue ? fn(database()) : writeTransaction(fn)
}

export function submit(store: DatabaseSync, write: Write): Discovery | undefined {
  if (!queue) return write(store)
  if (queue.length >= 1000) {
    dropped++
    return
  }
  const pending = { write, ref: {} }
  queue.push(pending)
  return pending.ref
}

export function resumeWrites(finish: (dropped: number) => void) {
  const pending = queue
  if (!pending) throw new Error('No active compaction')
  const batch = pending.slice(0, 25)
  writeTransaction((store) => {
    for (const entry of batch) entry.ref.id = entry.write(store)
    if (batch.length === pending.length) finish(dropped)
  })
  pending.splice(0, batch.length)
  if (pending.length) return
  cursors.clear()
  queue = undefined
}
