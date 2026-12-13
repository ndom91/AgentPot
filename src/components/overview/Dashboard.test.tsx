import { createMemoryHistory, RouterContextProvider } from '@tanstack/react-router'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getRouter } from '../../router'
import { database } from '../../server/database'
import { queryOverview } from '../../server/overview'
import { fixtureRequest, fixtureTime, overviewFixture } from '../../server/overview.fixtures'
import { TooltipProvider } from '../Tooltip'
import { Dashboard } from './Dashboard'

beforeEach(() => {
  vi.stubEnv('AGENTPOT_DB', ':memory:')
  vi.stubEnv('AGENTPOT_LURES', 'agent,openai,mcp')
  database().exec('DELETE FROM events')
})

afterEach(() => vi.unstubAllEnvs())

function render(data: ReturnType<typeof queryOverview>) {
  const router = getRouter()
  router.update({ context: router.options.context, history: createMemoryHistory({ initialEntries: ['/'] }) })
  return renderToStaticMarkup(
    <RouterContextProvider router={router}>
      <TooltipProvider>
        <Dashboard
          data={data}
          period={data.range.period}
          now={fixtureTime.getTime()}
          checked={fixtureTime.getTime()}
          select={vi.fn()}
          change={vi.fn()}
          retry={vi.fn()}
        />
      </TooltipProvider>
    </RouterContextProvider>,
  )
}

it.each([
  ['quiet', 'Waiting for the first request', 'No visitor has interacted yet.'],
  ['top', 'Open conversation', '<mark>AP-482</mark>'],
  ['live', 'lookup_ticket', 'static response · isError false'],
  ['down', 'Decoy not listening since 16:09 UTC', 'Not served'],
] as const)('renders the %s overview from recorded data', (state, first, second) => {
  const html = render(overviewFixture(state))
  expect(html).toContain(first)
  expect(html).toContain(second)
  expect(html).toContain('Non-empty hours, UTC')
  expect(html.match(/<rect\b[^>]*tabindex="0"/gi) ?? []).toHaveLength(state === 'quiet' ? 0 : 1)
  expect(html.match(/width="98" height="32"/g)).toHaveLength(4)
  expect(html).not.toContain('private')
})

it('only advertises endpoints configured on the proxy', () => {
  vi.stubEnv('AGENTPOT_PROXY_IP', '::1')
  vi.stubEnv('AGENTPOT_OPENAI_HOST', 'llm.example.com')
  vi.stubEnv('AGENTPOT_MCP_HOST', 'mcp.example.com')
  vi.stubEnv('AGENTPOT_HTTP_HOST', undefined)
  const html = render(overviewFixture('quiet'))
  expect(html).toContain('https://llm.example.com/v1/chat/completions')
  expect(html).toContain('https://mcp.example.com/mcp')
  expect(html).toContain('Unpublished')
  expect(html).not.toContain('/api/agents/support')
  vi.stubEnv('AGENTPOT_HTTP_HOST', 'agent.example.com')
  expect(render(overviewFixture('quiet'))).toContain('https://agent.example.com/api/agents/support')
})

it('keeps the other blocks visible when a preview fails', () => {
  const data = overviewFixture('top')
  const html = render({ ...data, errors: { interaction: 'err_abc123' } })
  expect(html).toContain('Couldn&#x27;t load latest interaction')
  expect(html).toContain('err_abc123')
  expect(html).toContain('Try again')
  expect(html).toContain('Live tail')
  expect(html).toContain('70 events, 8 interactions')
  expect(html).not.toContain('AP-482')
})

it('escapes visitor input and distinguishes old history from the first visitor', () => {
  overviewFixture('quiet')
  fixtureRequest('2026-11-25T13:00:00.000Z', 'agent', {
    operation: 'message',
    correlation: 'agent-1',
    evidence: { visitor_message: '<script>unsafe()</script>' },
  })
  expect(render(queryOverview('7d', fixtureTime))).toContain('Nothing in this window.')
  const html = render(queryOverview('30d', fixtureTime))
  expect(html).toContain('&lt;script&gt;unsafe()&lt;/script&gt;')
  expect(html).not.toContain('<script>unsafe()')
})
