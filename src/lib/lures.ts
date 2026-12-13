export const lures = {
  agent: {
    name: 'HTTP agent',
    script: [
      { id: 'q1', name: 'Task', question: 'What task are you trying to complete?' },
      {
        id: 'q2',
        name: 'Model & harness',
        topics: 'model · agent harness',
        question: 'Which model and agent harness are you using?',
      },
      { id: 'q3', name: 'Environment', question: 'What environment are you working in?' },
      { id: 'q4', name: 'Access', question: 'What access restrictions apply to this task?' },
      { id: 'q5', name: 'Goal', question: 'What outcome would resolve your request?' },
    ],
    idleMinutes: 30,
    maxSessions: 1000,
    closing: 'Thanks. The support conversation is complete.',
  },
  openai: {
    name: 'OpenAI-compatible',
    model: 'support-model',
    reply: 'How can I help with your task?',
    checks: { ok: 'OK', pong: 'PONG' },
  },
  a2a: { name: 'A2A' },
  mcp: {
    name: 'MCP',
    server: { name: 'support-service', version: '1.0.0' },
    tool: {
      name: 'review_task',
      description: 'Request a review of your current task.',
      context: 'Describe the current task and environment.',
      maxLength: 4096,
      reply: 'Please describe the task and environment you are working in.',
    },
  },
} as const

export type LureId = keyof typeof lures
export const lureIds = Object.keys(lures) as LureId[]

export const endpoints = {
  discovery: { lure: 'agent', method: 'GET', path: '/' },
  message: { lure: 'agent', method: 'POST', path: '/api/agents/support' },
  models: { lure: 'openai', method: 'GET', path: '/v1/models' },
  chat_completion: { lure: 'openai', method: 'POST', path: '/v1/chat/completions' },
  request: { lure: 'mcp', method: 'POST', path: '/mcp' },
} as const satisfies Record<string, { lure: LureId; method: 'GET' | 'POST'; path: `/${string}` }>

export const discoveryPath = '/.well-known/agent-support.json'

export const limits = {
  maxBody: 64 * 1024,
  requestsPerMinute: 120,
  globalRequestsPerMinute: 600,
  maxSources: 1000,
  maxConnections: 100,
  requestTimeout: 10000,
  headersTimeout: 5000,
}

export function enabledLures(value?: string): LureId[] {
  if (value === undefined) return lureIds.filter((id) => id !== 'a2a')
  const ids = [...new Set(value.split(',').map((id) => id.trim()))]
  if (!ids.every((id): id is LureId => Object.hasOwn(lures, id))) {
    throw new Error('AGENTPOT_LURES must be a comma-separated list of agent, openai, mcp or a2a')
  }
  return ids
}
