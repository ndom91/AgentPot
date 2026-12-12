import { queryOptions, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { formatTime } from '../components/Evidence'
import { TextLink } from '../components/TextLink'
import { enabledLures, endpoints, type LureId, lureIds, lures } from '../lib/lures'

const getLures = createServerFn({ method: 'GET' }).handler(async () => {
  const { requireOperator } = await import('../server/page.server')
  await requireOperator('/lures')
  const { lureActivity } = await import('../server/events.mjs')
  return { activity: lureActivity(), enabled: enabledLures(process.env.AGENTPOT_LURES) }
})

function luresQuery() {
  return queryOptions({ queryKey: ['lures'], queryFn: ({ signal }) => getLures({ signal }), staleTime: 30_000 })
}

export const Route = createFileRoute('/_operator/lures')({
  head: () => ({ meta: [{ title: 'Lures · AgentPot' }] }),
  gcTime: 0,
  loader: async ({ context }) => {
    if (import.meta.env.SSR) return
    await context.queryClient.fetchQuery(luresQuery())
  },
  component: Lures,
})

function Lures() {
  const { enabled, activity } = useSuspenseQuery(luresQuery()).data
  return (
    <div className="report">
      <header className="toolbar">
        <div>
          <h1>Lures</h1>
          <span className="toolbar-count">
            {enabled.length} configured · {lureIds.length} available
          </span>
        </div>
      </header>
      {lureIds.map((id) => {
        const stats = activity.find((row) => row.lure === id)
        return (
          <section key={id} className="report-section">
            <div>
              <h2>{lures[id].name}</h2>
              <p className="caption">
                {enabled.includes(id) ? 'Enabled in configuration' : 'Disabled in configuration'}
              </p>
              {Object.values(endpoints)
                .filter((route) => route.lure === id)
                .map((route) => (
                  <code key={route.path}>
                    {route.method} {route.path}
                  </code>
                ))}
              <TextLink to="/events" preload={false} search={{ lure: id }}>
                View events ({stats?.events ?? 0})
              </TextLink>
            </div>
            <div>
              <p>
                {stats?.requests ?? 0} HTTP {stats?.requests === 1 ? 'request' : 'requests'} ·{' '}
                {stats?.interactions ?? 0} {stats?.interactions === 1 ? 'interaction' : 'interactions'}
              </p>
              <p className="caption">{stats ? `Last recorded ${formatTime(stats.latest)}` : 'No retained events'}</p>
              <Behavior id={id} />
            </div>
          </section>
        )
      })}
      <p className="report-note">
        Counts cover retained events. Interactions include messages, chat completions and tool calls. Set{' '}
        <code>AGENTPOT_LURES</code> to a comma-separated list of <code>agent</code>, <code>openai</code> and{' '}
        <code>mcp</code>, then restart.
      </p>
    </div>
  )
}

function Behavior({ id }: { id: LureId }) {
  if (id === 'agent')
    return (
      <>
        <h3>Scripted questions · {lures.agent.idleMinutes} min idle timeout</h3>
        <ol>
          {lures.agent.script.map(({ question }) => (
            <li key={question}>{question}</li>
          ))}
        </ol>
        <p>Closing reply: {lures.agent.closing}</p>
      </>
    )
  if (id === 'openai')
    return (
      <>
        <h3>{lures.openai.model} · Streaming supported</h3>
        <p>Default reply: {lures.openai.reply}</p>
        <p>
          Simple liveness replies: {Object.values(lures.openai.checks).join(', ')}. No tool calls or structured response
          formats.
        </p>
      </>
    )
  const { server, tool } = lures.mcp
  return (
    <>
      <h3>
        {server.name} {server.version} · Stateless Streamable HTTP
      </h3>
      <p>
        <code>{tool.name}</code> {tool.description}
      </p>
      <p>
        Required: <code>context</code> (string, up to {tool.maxLength} characters). {tool.context}
      </p>
      <p>Reply: {tool.reply}</p>
    </>
  )
}
