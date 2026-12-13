import { lures } from './lures'

export const lureNames = {
  agent: lures.agent.name,
  openai: lures.openai.name,
  mcp: lures.mcp.name,
  a2a: lures.a2a.name,
  unmatched: 'Unmatched',
}

type Lure = keyof typeof lureNames
type EventSearch = { event?: number; lure?: Lure; before?: number; after?: number }

export function parseLure(value: unknown): Lure | undefined {
  return typeof value === 'string' && Object.hasOwn(lureNames, value) ? (value as Lure) : undefined
}

function positiveId(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

export function normalizeEventSearch(search: Record<string, unknown>): EventSearch {
  const before = positiveId(search.before)
  return {
    event: positiveId(search.event),
    lure: parseLure(search.lure),
    before,
    after: before === undefined ? positiveId(search.after) : undefined,
  }
}

export function validateEventQuery(input: unknown): EventSearch {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid event query')
  const search = input as Record<string, unknown>
  const normalized = normalizeEventSearch(search)
  if (Object.entries(normalized).some(([key, value]) => search[key] !== value)) {
    throw new Error('Invalid event query')
  }
  return normalized
}

export function lureName(lure: string) {
  const known = parseLure(lure)
  return known ? lureNames[known] : lure
}
