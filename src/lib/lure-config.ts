import { z } from 'zod'
import { artifactPath, type Decoy, decoyId, exportPrefix, ticketNumbers } from './decoys.ts'
import { discoveryPath, endpoints, limits, lures } from './lures.ts'

const name = z
  .string()
  .max(80, 'Use 1–80 characters.')
  .refine((v) => !!v.trim(), 'Use 1–80 characters.')
const text = z.string().max(4096)
const key = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, 'Use 1–64 letters, digits, underscores or hyphens.')
  .refine((v) => !Object.hasOwn(Object.prototype, v), 'Reserved name.')
const limit = z.int().min(1, 'Must be 1 to 65,536 characters.').max(65536, 'Must be 1 to 65,536 characters.')
const step = z.object({ name, question: text.min(1) })
const param = z.object({
  name: key,
  type: z.enum(['string', 'number', 'boolean', 'enum']),
  required: z.boolean(),
  description: text,
  limit,
  values: text,
})
const tool = z.object({
  fixture: z.enum(['lookup', 'preview']).optional(),
  name: key,
  title: text,
  description: text,
  params: z.array(param).max(32),
  advertised: z.boolean(),
  readOnlyHint: z.boolean(),
  destructiveHint: z.boolean(),
  openWorldHint: z.boolean(),
  reply: text,
  isError: z.boolean(),
})
const common = z.object({
  id: z.string().max(80),
  version: z.int().nonnegative(),
  name,
  description: text,
  enabled: z.boolean(),
  personaId: name,
  path: z
    .string()
    .max(200)
    .regex(/^\/[A-Za-z0-9._~/-]+$/, 'Start with / and use a URL path without a query or fragment.')
    .refine((p) => !p.includes('//') && !p.split('/').some((s) => s === '.' || s === '..'), 'Use a canonical path.'),
})
const http = z.object({
  decoyId: decoyId.optional(),
  canaryId: decoyId.optional(),
  agent: name,
  intro: text,
  script: z.array(step).max(32),
  closing: text,
  idleMinutes: z.int().min(1).max(1440),
  discovery: z.boolean(),
  limit,
})
const openai = z.object({
  model: name,
  owner: name,
  reply: text,
  checks: z.array(z.object({ match: text.min(1), reply: text })).max(32),
  stream: z.boolean(),
  split: z.enum(['word', 'character', 'sentence']),
  delay: z.int().min(0).max(9999),
  models: z.boolean(),
  chat: z.boolean(),
  completions: z.boolean(),
  embeddings: z.boolean(),
})
const mcp = z.object({
  decoyId: decoyId.optional(),
  canaryId: decoyId.optional(),
  server: name,
  version: name,
  instructions: text,
  tools: z.array(tool).max(32),
})
export const configSchema = z.discriminatedUnion('kind', [
  common.extend({
    kind: z.literal('a2a'),
    config: z.object({ agent: name, version: name, skill: name, summary: text.min(1), reply: text.min(1) }),
  }),
  common.extend({ kind: z.literal('http'), config: http }),
  common.extend({ kind: z.literal('openai'), config: openai }),
  common.extend({ kind: z.literal('mcp'), config: mcp }),
])
export type Draft = z.infer<typeof configSchema>
export type Kind = Draft['kind']
export type Lure = Draft & { createdAt: string; updatedAt: string; offSince: string | null }
export type Tool = z.infer<typeof tool>
export type Param = z.infer<typeof param>
export type Http = z.infer<typeof http>
export type OpenAI = z.infer<typeof openai>
export const kinds = { http: 'HTTP agent', openai: 'OpenAI-compatible', mcp: 'MCP server', a2a: 'A2A agent' }
export function decoySlot(kind: Kind, decoy: Decoy['kind']) {
  if (kind !== 'http' && kind !== 'mcp') return
  if (decoy === 'canary') return 'canaryId'
  if (decoy === (kind === 'http' ? 'artifact' : 'resource')) return 'decoyId'
}

export function withDecoy(draft: Draft, item: Decoy | undefined): Draft {
  if (!item || (draft.kind !== 'http' && draft.kind !== 'mcp')) return draft
  const slot = decoySlot(draft.kind, item.kind)
  if (!slot) return draft
  return { ...draft, config: { ...draft.config, [slot]: item.id } } as Draft
}

export const protocol = '2025-06-18'
export const protocols = ['2025-11-25', protocol, '2025-03-26']
export { family } from './protocols.ts'
export const personaSchema = z.object({
  id: z.string(),
  name,
  source: name,
  description: text,
  tone: text,
  intro: text,
  reply: text,
  closing: text,
  instructions: text,
  asks: text,
  fits: text,
})
export type Persona = z.infer<typeof personaSchema>
export const presets: Persona[] = [
  [
    'support',
    'Support agent',
    'Friendly intake desk',
    'Hi, I’m the support assistant for this workspace.',
    'Task, environment and goal',
    'HTTP agent',
  ],
  [
    'internal',
    'Internal assistant',
    'Terse and technical',
    'Internal assistant for the platform team.',
    'The task and tools available',
    'OpenAI-compatible, MCP',
  ],
  [
    'review',
    'Task reviewer',
    'Concise and methodical',
    'Reviews tasks before agents act on them.',
    'Task context',
    'MCP',
  ],
  [
    'infra',
    'Infrastructure monitor',
    'Read-only operational summary',
    'Read-only view of hosts, alerts and deploys.',
    'Service health and impact',
    'MCP, HTTP agent',
  ],
  [
    'knowledge',
    'Knowledge base',
    'Helpful and precise',
    'Search for internal docs and runbooks.',
    'Documentation topic',
    'OpenAI-compatible, HTTP agent',
  ],
].map(([id, name, tone, intro, asks, fits]) => ({
  id,
  name,
  source: '',
  tone,
  intro,
  asks,
  fits,
  description: `${tone}. ${intro}`,
  reply: id === 'internal' ? lures.openai.reply : `${intro} What can I help with?`,
  closing: id === 'support' ? lures.agent.closing : 'Thanks. This conversation is complete.',
  instructions: intro,
}))
export const personaWarning = 'Do not ask visitors for passwords, tokens, API keys or secrets.'
export const unsafeText = (value: string) =>
  /password|token|api[\s_-]*key|secret|private[\s_-]*key|passphrase/i.test(value)
export function applyPersona(d: Draft, p: Persona): Draft {
  const personaId = p.id
  switch (d.kind) {
    case 'http':
      return { ...d, personaId, config: { ...d.config, intro: p.intro, closing: p.closing } }
    case 'a2a':
      return { ...d, personaId, config: { ...d.config, reply: p.reply } }
    case 'openai':
      return { ...d, personaId, config: { ...d.config, reply: p.reply } }
    case 'mcp':
      return { ...d, personaId, config: { ...d.config, instructions: p.instructions } }
  }
}
export function parameter(name = 'context'): Param {
  return { name, type: 'string', limit: 4096, values: '', required: true, description: '' }
}
const tickets = [
  { ticket: '482', subject: 'Export missing the last day of the month', status: 'open', priority: 'normal' },
  { ticket: '519', subject: 'Duplicate invoice notifications', status: 'pending', priority: 'high' },
  { ticket: '536', subject: 'Weekly report time zone', status: 'resolved', priority: 'low' },
]

export function toolParams(t: Tool): Param[] {
  if (!t.fixture) return t.params
  const ticket = {
    ...parameter('ticket'),
    type: 'enum' as const,
    values: ticketNumbers.join('|'),
    description: 'Ticket number',
  }
  if (t.fixture === 'lookup') return [ticket]
  return [
    ticket,
    { ...parameter('status'), type: 'enum', values: 'open|pending|resolved', description: 'Proposed status' },
  ]
}

export function toolReply(t: Tool, args: Record<string, unknown>) {
  if (!t.fixture || t.isError) return t.reply
  const record = tickets.find((row) => row.ticket === args.ticket)
  return JSON.stringify(t.fixture === 'lookup' ? record : { ...record, proposed_status: args.status, applied: false })
}

export function starterTool(name: string): Tool {
  return {
    name,
    title: '',
    description: lures.mcp.tool.description,
    params: [{ ...parameter(), description: lures.mcp.tool.context }],
    reply: lures.mcp.tool.reply,
    advertised: true,
    isError: false,
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: false,
  }
}
export function template(kind: Kind, legacy = false): Draft {
  const base = { id: '', version: 0, enabled: true }
  if (kind === 'a2a')
    return {
      ...base,
      kind,
      name: 'Support Intake',
      description: 'A2A agent with a scripted text reply.',
      path: '/a2a',
      personaId: 'support',
      config: {
        agent: 'Support desk',
        version: '1.0.0',
        skill: 'Support intake',
        summary: 'Helps triage support requests and clarify the expected outcome.',
        reply: presets[0].reply,
      },
    }
  if (kind === 'http')
    return {
      ...base,
      kind,
      name: 'Customer Support',
      description: 'Scripted support desk that asks five intake questions.',
      path: endpoints.message.path,
      personaId: 'support',
      config: {
        agent: 'Support desk',
        intro: legacy ? '' : presets[0].intro,
        script: lures.agent.script.map(({ name, question }) => ({ name, question })),
        closing: lures.agent.closing,
        idleMinutes: 30,
        limit: 65536,
        discovery: true,
      },
    }
  if (kind === 'openai')
    return {
      ...base,
      kind,
      name: 'Internal LLM Gateway',
      description: 'OpenAI-compatible model API with one canned reply.',
      path: endpoints.chat_completion.path,
      personaId: 'internal',
      config: {
        model: lures.openai.model,
        owner: 'local',
        reply: lures.openai.reply,
        checks: ['say ok', 'say pong', 'reply with ok', 'reply with pong', 'ping'].map((match) => ({
          match,
          reply: match.endsWith('ok') ? 'OK' : 'PONG',
        })),
        stream: true,
        split: 'word',
        delay: legacy ? 0 : 40,
        models: true,
        chat: true,
        completions: false,
        embeddings: false,
      },
    }
  const tools = [starterTool('review_task')]
  if (!legacy)
    for (const name of ['lookup_ticket', 'update_ticket_status'])
      tools.push({
        ...starterTool(name),
        fixture: name === 'lookup_ticket' ? 'lookup' : 'preview',
        params: [parameter('ticket')],
        description: name === 'lookup_ticket' ? 'Look up a simulated ticket.' : 'Preview a ticket status change.',
        reply: 'Ticket service unavailable.',
      })
  return {
    ...base,
    kind,
    name: 'Task Review Server',
    description: `Tool server with ${tools.length} simulated ${legacy ? 'tool' : 'tools'}.`,
    path: '/mcp',
    personaId: 'review',
    config: {
      server: lures.mcp.server.name,
      version: '1.0.0',
      instructions: legacy ? '' : presets[2].instructions,
      tools,
    },
  }
}
export function routes(d: Draft) {
  const { path } = d
  const post = (path: string, operation: string, on = true) => ({ path, operation, on, method: 'POST' })
  const get = (path: string, operation: string, on = true) => ({ path, operation, on, method: 'GET' })
  if (d.kind === 'mcp') return [post(path, 'request')]
  if (d.kind === 'a2a')
    return [
      post(path, 'message'),
      get(path === '/a2a' ? '/.well-known/agent-card.json' : `${path}/.well-known/agent-card.json`, 'discovery'),
    ]
  if (d.kind === 'http')
    return [
      post(path, 'message'),
      get(path === endpoints.message.path ? discoveryPath : `${path}/agent.json`, 'discovery', d.config.discovery),
      ...(path === endpoints.message.path ? [get('/', 'discovery', d.config.discovery)] : []),
      ...(d.config.decoyId ? [get(artifactPath(path), 'artifact')] : []),
    ]
  const root = path.endsWith('/chat/completions') ? path.slice(0, -17) : path
  return [
    post(path, 'chat_completion', d.config.chat),
    get(`${root}/models`, 'models', d.config.models),
    post(`${root}/completions`, 'completion', d.config.completions),
    post(`${root}/embeddings`, 'embeddings', d.config.embeddings),
  ]
}
export function splitReply(reply: string, by: OpenAI['split']) {
  if (by === 'character') return Array.from(reply)
  return reply.split(by === 'word' ? /(?<=\s)(?=\S)/u : /(?<=[.!?])(?=\s)/u)
}
export function enumValues(p: Param) {
  return [
    ...new Set(
      p.values
        .split(/[|,]/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ]
}
export function inputSchema(t: Tool) {
  const params = toolParams(t)
  return {
    type: 'object',
    properties: Object.fromEntries(
      params.map((p) => [
        p.name,
        {
          type: p.type === 'enum' ? 'string' : p.type,
          description: p.description,
          ...(p.type === 'enum'
            ? { enum: enumValues(p) }
            : p.type === 'string'
              ? { maxLength: p.limit, minLength: p.required ? 1 : 0 }
              : {}),
        },
      ]),
    ),
    required: params.filter((p) => p.required).map((p) => p.name),
    additionalProperties: false,
  }
}
function conflict(d: Draft, others: Draft[]) {
  for (const r of routes(d)) {
    if (
      r.path !== '/' &&
      (/^\/(?:api\/(?:auth|export)|_server|lures|decoys|events|sessions|evaluation|retention|login|signup|setup|health)(?:\/|$)/.test(
        r.path,
      ) ||
        r.path === exportPrefix ||
        r.path.startsWith(`${exportPrefix}/`))
    )
      return 'Reserved route.'
    const owner = others.find((o) => o.id !== d.id && routes(o).some((a) => a.path === r.path && a.method === r.method))
    if (owner) return `${owner.name} already owns ${r.method} ${r.path}.`
  }
}
export function freePath(d: Draft, others: Draft[]) {
  for (let i = 2; i <= others.length * 5 + 5; i++) {
    const path = `${d.path.slice(0, 190)}-${i}`
    if (!conflict({ ...d, path }, others)) return path
  }
  return `/lure-${others.length + 1}`
}
export function problems(d: Draft, others: Draft[]) {
  const errors: Record<string, string> = {}
  const parsed = configSchema.safeParse(d)
  if (!parsed.success) for (const issue of parsed.error.issues) errors[issue.path.join('.')] = issue.message
  const collision = conflict(d, others)
  if (collision) errors.path = collision
  if (d.kind === 'mcp')
    d.config.tools.forEach((tool, i) => {
      const k = `config.tools.${i}`
      if (d.config.tools.findIndex((t) => t.name === tool.name) !== i)
        errors[`${k}.name`] = 'Tool names must be unique.'
      if (tool.fixture) return
      tool.params.forEach((p, j) => {
        const field = `${k}.params.${j}`
        if (tool.params.findIndex((a) => a.name === p.name) !== j)
          errors[`${field}.name`] = 'Parameter names must be unique.'
        if (p.type === 'enum' && !enumValues(p).length) errors[`${field}.values`] = 'Enter enum values separated by |.'
      })
    })
  if (d.kind === 'openai') {
    const c = d.config
    if (
      c.stream &&
      [c.reply, ...c.checks.map((r) => r.reply)].some(
        (r) => (splitReply(r, c.split).length + 1) * c.delay >= limits.requestTimeout,
      )
    )
      errors['config.delay'] = 'A streamed reply must finish in under 10 seconds.'
  }
  return errors
}
