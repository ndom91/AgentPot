export const protocols = { http: 'HTTP', mcp: 'MCP', openai: 'OpenAI', a2a: 'A2A', unmatched: 'Unrouted' }
export type Protocol = keyof typeof protocols

// Stored events call the HTTP agent family "agent".
export const family = (kind: Protocol) => (kind === 'http' ? ('agent' as const) : kind)
export const protocolFor = (value: string) => (value === 'agent' ? 'http' : value) as Protocol

export function protocolBadge(value: string) {
  if (value === 'unmatched') return undefined
  return value === 'agent' ? 'Agent' : protocols[protocolFor(value)]
}
