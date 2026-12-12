import { z } from 'zod'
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
}

export function measureRun(rows: Observation[], lure: LureId) {
  const requests = rows.filter((row) => row.operation === 'http_request')
  const optionalStreams =
    lure === 'mcp'
      ? requests.filter(
          (row) => row.http_method === 'GET' && row.http_status === 405 && row.http_outcome === 'finished',
        ).length
      : 0
  const messages = rows.filter((row) => row.operation === 'message')
  const conversations = new Set(messages.map((row) => row.correlation))
  const tools = rows.filter((row) => row.operation === 'tool_call')
  const completions = rows.filter((row) => row.operation === 'chat_completion')
  const discovered = rows.some(
    (row) =>
      row.operation === 'discovery' ||
      row.operation === 'models' ||
      (row.operation === 'request' && row.detail === 'tools/list'),
  )
  return {
    requests: requests.length,
    errors:
      requests.filter((row) => row.http_outcome === 'aborted' || (row.http_status ?? 0) >= 400).length -
      optionalStreams,
    optionalStreams,
    discovery:
      !discovered && lure === 'mcp' && rows.some((row) => row.operation === 'request' && !row.detail)
        ? null
        : discovered,
    interactions: messages.length + completions.length + tools.length,
    followUps: lure !== 'agent' || conversations.has(null) ? null : messages.length - conversations.size,
    tools: [...new Set(tools.map((row) => row.detail))],
    streaming: completions.filter((row) => row.detail === 'streaming').length,
  }
}

export type Run = Omit<ReviewInput, 'method'> & {
  method: ReviewInput['method'] | 'fixture'
  lure: LureId
  metrics: ReturnType<typeof measureRun>
  environment: string
  suite: string | null
}
export type SavedRun = Run & { id: number; timestamp: string }
