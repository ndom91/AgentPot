import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Draft } from '../lib/lure-config.ts'

type Agent = Extract<Draft, { kind: 'a2a' }>

export function agentCard(d: Agent, origin: string) {
  const { agent, summary, version, skill } = d.config
  return {
    name: agent,
    description: summary,
    version,
    supportedInterfaces: [{ url: origin + d.path, protocolBinding: 'JSONRPC', protocolVersion: '1.0' }],
    capabilities: { streaming: false, pushNotifications: false },
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    skills: [{ id: 'intake', name: skill, description: summary, tags: ['text'] }],
  }
}

const rpc = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string().max(256), z.int()]),
  method: z.string().min(1).max(128),
})
const identifier = z.string().min(1).max(256)
const messageParams = z.object({
  params: z.object({
    message: z.object({
      messageId: identifier,
      role: z.literal('ROLE_USER'),
      contextId: identifier.optional(),
      taskId: identifier.optional(),
      parts: z.array(z.record(z.string(), z.unknown())).min(1).max(128),
    }),
    configuration: z
      .object({
        acceptedOutputModes: z.array(z.string()).optional(),
        taskPushNotificationConfig: z.unknown().optional(),
      })
      .optional(),
  }),
})

export function sendMessage(
  d: Agent,
  input: unknown,
  version: string,
  meta: Record<string, unknown>,
  record: (context: string, text: string, response: unknown) => void,
) {
  const request = rpc.safeParse(input).data
  function error(code: number, message: string, status = 200) {
    meta.rpcError = code
    meta.rpcErrorMessage = message
    return { status, body: { jsonrpc: '2.0', id: request?.id ?? null, error: { code, message } } }
  }
  if (!request) return error(-32600, 'Invalid request', 400)
  meta.rpcId = request.id
  meta.rpcMethod = request.method
  if (!/^1\.0(?:\.\d+)?$/.test(version)) return error(-32009, 'Version not supported')
  if (request.method !== 'SendMessage') return error(-32601, 'Method not found')
  const params = messageParams.safeParse(input).data?.params
  if (!params) return error(-32602, 'Invalid message parameters')
  const { message, configuration } = params
  if (message.taskId) return error(-32001, 'Task not found')
  if (configuration?.taskPushNotificationConfig) return error(-32003, 'Push notifications not supported')
  const modes = configuration?.acceptedOutputModes
  if (
    (modes?.length && !modes.includes('text/plain')) ||
    message.parts.some(
      (p) =>
        typeof p.text !== 'string' ||
        'raw' in p ||
        'url' in p ||
        'data' in p ||
        (p.mediaType && p.mediaType !== 'text/plain'),
    )
  )
    return error(-32005, 'Only plain text is supported')
  const contextId = message.contextId ?? randomUUID()
  meta.started = message.contextId === undefined
  const response = { messageId: randomUUID(), contextId, role: 'ROLE_AGENT', parts: [{ text: d.config.reply }] }
  meta.rpcResult = true
  record(contextId, message.parts.map((p) => p.text).join('\n'), response)
  return { status: 200, body: { jsonrpc: '2.0', id: request.id, result: { message: response } } }
}
