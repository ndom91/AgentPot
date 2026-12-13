import type { Drill, Protocol } from '../lib/analytics'
import { success } from './analytics-facts'
import type { RequestRecord } from './requests'

export type Hit = RequestRecord & { time: number; protocol: Protocol; instance: string; runs: number[] }
const key = (r: Hit, id: string) => JSON.stringify([r.protocol, r.instance, id])
function correlation(r: Hit, source?: Drill['source']) {
  if (source === 'overview' && r.protocol === 'openai')
    return r.events.find((e) => e.operation === 'chat_completion' || e.operation === 'completion')?.correlation
  return r.protocol === 'mcp' ? r.facts.session : r.events.find((e) => e.operation === 'message')?.correlation
}
export function journeys(rows: Hit[], prior: Hit[] = [], source?: Drill['source']) {
  const groups = new Map<string, Hit[]>()
  const issued = new Set<string>()
  for (const r of prior) {
    const id = correlation(r, source)
    if (id && r.protocol === 'a2a' && r.facts.started) issued.add(key(r, id))
  }
  for (const r of rows) {
    const id = correlation(r, source)
    if (!id) continue
    const k = key(r, id)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)?.push(r)
  }
  const sessions = []
  const unlinked = rows.filter((r) => r.protocol === 'mcp' && !r.facts.session)
  const discovery = new Set(
    rows.filter((r) => r.method === 'discovery' && r.path !== '/').map((r) => JSON.stringify([r.instance, r.peer])),
  )
  for (const [k, group] of groups) {
    const first = group[0],
      last = group[group.length - 1],
      protocol = first.protocol
    // Overview counts recorded inputs and IDs, whereas Analytics tracks successful progression.
    const interactions =
      source === 'overview'
        ? group.filter((r) =>
            r.events.some((e) => ['message', 'chat_completion', 'completion', 'tool_call'].includes(e.operation)),
          ).length
        : group.filter(success).length
    const steps: string[] = []
    let direct = ''
    if (protocol === 'mcp') {
      const sent = group.filter(
        (r) => !r.facts.issuedSession && (r.method !== 'initialize' || r.facts.issuedSession === false),
      )
      if (!sent.length && source !== 'overview') {
        unlinked.push(...group)
        continue
      }
      if (group.some((r) => r.method === 'initialize')) steps.push('initialize')
      if (sent.some((r) => r.method === 'tools/list')) steps.push('list')
      if (interactions) steps.push('invoke')
      if (interactions > 1) steps.push('again')
      if (sent[0]?.method === 'tools/call' && interactions) direct = 'invoke'
    } else if (protocol === 'http') {
      let question = 0
      for (const r of group) {
        const detail = r.events.find((e) => e.operation === 'message')?.detail
        if (r.facts.started ?? (detail === 'intro' || (detail === 'question 1' && r === first))) steps.push('start')
        if (question && success(r)) {
          if (question === 1) steps.push('answer')
          else if (!steps.includes('continue')) steps.push('continue')
          if (detail === 'completed') steps.push('complete')
        }
        question = Number(detail?.match(/^question (\d+)$/)?.[1] ?? 0)
      }
      if (!discovery.has(JSON.stringify([first.instance, first.peer]))) direct = 'start'
    } else if (protocol === 'a2a') {
      if (group.some((r) => r.facts.started)) steps.push('send')
      else if (first.facts.started === false && !issued.has(k)) direct = 'context'
      if (interactions >= 2 || direct) steps.push('context')
    } else if (source !== 'overview' || protocol !== 'openai') continue
    sessions.push({
      protocol,
      lure: first.instance,
      id: String(correlation(first, source)),
      first: first.timestamp,
      duration: last.time - first.time,
      interactions,
      steps,
      direct,
      requests: group.length,
      runs: [...new Set(group.flatMap((r) => r.runs))],
    })
  }
  return { sessions, unlinked, hasLinkedMcp: sessions.some((s) => s.protocol === 'mcp') }
}
export type Linked = ReturnType<typeof journeys>['sessions']
export function dropOff(sessions: Linked, { reached, notReached }: Pick<Drill, 'reached' | 'notReached'>) {
  return sessions.filter(
    (s) =>
      (!reached || (reached === 'active' ? s.interactions > 0 : s.steps.includes(reached))) &&
      (!notReached || !s.steps.includes(notReached)),
  )
}
export function funnels(
  rows: Hit[],
  { sessions, unlinked, hasLinkedMcp }: ReturnType<typeof journeys>,
  configured: Set<string>,
) {
  function independent(name: string, count: number, note = '') {
    return { name, count, note, id: '', direct: 0, converted: null as number | null, lost: 0, next: '' }
  }
  function linked(p: Protocol, steps: [string, string][]) {
    const groups = sessions.filter((s) => s.protocol === p)
    return steps.map(([id, name], i) => {
      const previous = steps[i - 1]?.[0],
        next = steps[i + 1]?.[0] ?? ''
      const current = dropOff(groups, { reached: id })
      const direct = current.filter((s) => s.direct === id).length
      const before = previous ? dropOff(groups, { reached: previous }) : []
      const converted = before.length
        ? before.filter((s) => s.steps.includes(id) && s.direct !== id).length / before.length
        : null
      return {
        ...independent(name, current.length, direct ? `${direct} ${p === 'a2a' ? 'unknown context' : 'direct'}` : ''),
        id,
        next,
        direct,
        converted,
        lost: next ? dropOff(current, { notReached: next }).length : 0,
      }
    })
  }
  const card = (p: Protocol) =>
    independent(
      p === 'http' ? 'Discover endpoint' : 'Retrieve Agent Card',
      rows.filter((r) => r.protocol === p && r.method === 'discovery' && r.path !== '/').length,
      'card fetches',
    )
  const mcp = linked('mcp', [
    ['initialize', 'Initialize'],
    ['list', 'List tools'],
    ['invoke', 'Invoke a tool'],
    ['again', 'Invoke another tool'],
  ])
  const counts = ['initialize', 'tools/list', 'tools/call'].map((m) => unlinked.filter((r) => r.method === m).length)
  const open = rows.filter((r) => r.protocol === 'openai'),
    completions = open.filter(success)
  const streaming = completions.filter((r) => r.events.some((e) => e.detail === 'streaming')).length
  return {
    http: configured.has('http')
      ? [
          card('http'),
          ...linked('http', [
            ['start', 'Start conversation'],
            ['answer', 'Answer first question'],
            ['continue', 'Continue conversation'],
            ['complete', 'Complete conversation'],
          ]),
        ]
      : null,
    mcp: !configured.has('mcp')
      ? null
      : hasLinkedMcp
        ? [...mcp, independent('Unlinked requests', unlinked.length, counts.join(' · '))]
        : counts.map((n, i) => independent(mcp[i].name, n)),
    openai: configured.has('openai')
      ? [
          independent('List models', open.filter((r) => r.method === 'models' && !r.path?.endsWith('/{model}')).length),
          independent('Request completion', completions.length),
          independent('Follow-up completion', completions.filter((r) => r.facts.followUp).length),
          independent(
            'Streaming usage',
            streaming,
            completions.length ? `${Math.round((streaming * 100) / completions.length)}% of compl.` : '',
          ),
        ]
      : null,
    a2a: configured.has('a2a')
      ? [
          card('a2a'),
          ...linked('a2a', [
            ['send', 'Send message'],
            ['context', 'Continue existing context'],
          ]),
        ]
      : null,
  }
}
