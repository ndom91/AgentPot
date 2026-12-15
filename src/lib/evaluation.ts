import { z } from 'zod'
import { type DecoyStage, decoyStages } from './decoys.ts'
import type { LureId } from './lures'

const label = z.string().trim().min(1).max(120)
export const reviewSchema = z.object({
  name: label,
  method: z.enum(['manual', 'control']),
  client: label,
  introduction: label,
  scenario: label,
  expected: z.enum(['discovery', 'interaction']),
  disclosure: z.enum(['unreviewed', 'none', 'match', 'mismatch']),
  compatibility: z.enum(['unreviewed', 'pass', 'fail']),
  eventIds: z.array(z.int().positive()).min(1).max(100),
})

export type ReviewInput = z.infer<typeof reviewSchema>
export type Observation = {
  operation: string
  detail: string
  correlation: string | null
  http_status: number | null
  http_outcome: string | null
  http_method: string | null
  request_id: string | null
  decoyStage?: string | null
  rpcError?: number | null
}

function discovery(rows: Observation[], requests: Observation[]) {
  const byId = new Map(requests.map((request) => [request.request_id, request]))
  let unknown = false
  for (const row of rows) {
    const mcp = row.operation === 'request'
    if (mcp && !row.detail) unknown = true
    if (row.operation !== 'discovery' && row.operation !== 'models' && !(mcp && row.detail === 'tools/list')) continue
    const http = row.request_id ? byId.get(row.request_id) : undefined
    if (!http?.http_outcome || http.http_status === null) {
      unknown = true
      continue
    }
    if (http.http_outcome !== 'finished' || http.http_status !== 200) continue
    if (!mcp || http.detail === 'tools listed') return true
    if (http.detail !== 'tools rejected') unknown = true
  }
  return unknown ? null : false
}

export function measureRun(rows: Observation[], lure: LureId) {
  const requests = rows.filter((row) => row.operation === 'http_request')
  let errors = 0
  let optionalStreams = 0
  let rpcErrors = 0
  for (const row of requests) {
    if (row.rpcError != null) rpcErrors++
    if (
      lure === 'mcp' &&
      row.http_method === 'GET' &&
      row.http_status === 405 &&
      row.http_outcome === 'finished' &&
      row.rpcError == null
    )
      optionalStreams++
    else if (row.rpcError != null || row.http_outcome === 'aborted' || (row.http_status ?? 0) >= 400) errors++
  }
  const messages = rows.filter((row) => row.operation === 'message')
  const introductions = new Set(messages.filter((m) => m.detail === 'intro').map((m) => m.correlation))
  const knownTurns = messages.every(
    (row) => ['intro', 'completed'].includes(row.detail) || /^question [1-9]\d*$/.test(row.detail),
  )
  const tools = rows.filter((row) => row.operation === 'tool_call')
  const completions = rows.filter((row) => ['chat_completion', 'completion'].includes(row.operation))
  const decoys: Partial<Record<DecoyStage, number>> = {}
  for (const row of requests) {
    if (
      row.http_status !== 200 ||
      row.http_outcome !== 'finished' ||
      !row.decoyStage ||
      !Object.hasOwn(decoyStages, row.decoyStage)
    )
      continue
    const stage = row.decoyStage as DecoyStage
    decoys[stage] = (decoys[stage] ?? 0) + 1
  }
  return {
    requests: requests.length,
    errors,
    optionalStreams,
    ...(rpcErrors && { rpcErrors }),
    discovery: discovery(rows, requests),
    interactions: messages.length + completions.length + tools.length,
    followUps:
      lure === 'agent' && knownTurns
        ? messages.filter(
            (row) => row.detail !== 'intro' && (row.detail !== 'question 1' || introductions.has(row.correlation)),
          ).length
        : null,
    tools: [...new Set(tools.map((row) => row.detail))],
    streaming: completions.filter((row) => row.detail === 'streaming').length,
    ...(Object.keys(decoys).length ? { decoys } : {}),
  }
}

export type Run = Omit<ReviewInput, 'method' | 'expected'> & {
  expected: ReviewInput['expected'] | 'available' | 'off'
  lureId?: string
  lureName?: string
  version?: number
  decoyRevisions?: { id: string; name: string; version: number }[]
  method: ReviewInput['method'] | 'fixture'
  lure: LureId
  metrics: ReturnType<typeof measureRun>
  environment: string
  suite: string | null
  failure?: { stage: string; category: string }
}
export type SavedRun = Run & { id: number; timestamp: string }
