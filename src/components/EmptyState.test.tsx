import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, RouterContextProvider } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { allRequests, eventListFilters, normalizeRequests } from '../lib/requests'
import { getRouter } from '../router'
import { tagServerError } from '../server/console-error'
import { querySessions } from '../server/conversations'
import { database } from '../server/database'
import { activity } from '../server/lure-activity'
import { retainedTraffic } from '../server/overview'
import { fixtureRequest, fixtureTime, overviewFixture } from '../server/overview.fixtures'
import { listenerSnapshot } from '../server/page.server'
import { queryRequests } from '../server/requests'
import { FilteredEvents } from './FilteredEvents'
import { ListError } from './ListError'
import { Removed } from './NotFound'
import { ListenerContext } from './SidebarStatus'
import { NoSessionMatch, TrafficFacts } from './TrafficEmpty'

beforeEach(() => {
  vi.stubEnv('AGENTPOT_DB', ':memory:')
  vi.stubEnv('AGENTPOT_LURES', 'agent,openai,mcp')
  vi.stubEnv('AGENTPOT_INSTANCE', 'empty-fixture')
  database().exec('DELETE FROM events')
  overviewFixture('quiet')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

function render(node: ReactNode) {
  const router = getRouter()
  router.update({ context: router.options.context, history: createMemoryHistory({ initialEntries: ['/'] }) })
  const client = router.options.context.queryClient
  client.setQueryData(['shell'], { policy: { days: 9 } })
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <RouterContextProvider router={router}>
        <ListenerContext value={listenerSnapshot()}>{node}</ListenerContext>
      </RouterContextProvider>
    </QueryClientProvider>,
  )
  client.clear()
  return html
}
const now = fixtureTime.getTime()
const time = fixtureTime.toISOString()

it('waits only while listening, and keeps Test traffic out of sessions and request totals', () => {
  fixtureRequest(time, 'agent', { operation: 'message', correlation: 'test_hidden' })
  fixtureRequest(time, 'mcp', { operation: 'request', correlation: 'test_hidden', meta: { session: 'sandbox' } })
  expect(querySessions().sessions).toHaveLength(0)
  expect(activity(database(), 'mcp', now)).toMatchObject({ requests: 0, events: 0, sessions: 0 })
  expect(retainedTraffic().stats.events).toBe(0)
  const first = render(<TrafficFacts data={retainedTraffic()} sessions={false} />)
  expect(first).toContain('data-kind="waiting"')
  expect(first).toContain('role="status"')
  expect(first).toContain('aria-label="Copy Customer Support endpoint"')
  expect(first).toContain('panel=test')
  expect(first).toContain('shape-rendering="crispEdges"')
  expect(render(<TrafficFacts data={retainedTraffic()} sessions />)).toContain('Nothing has reached the decoy.')
  database().prepare('UPDATE listener SET stopped=?').run(now)
  const down = render(<TrafficFacts data={retainedTraffic()} sessions={false} />)
  expect(down).toContain('data-kind="error"')
  expect(down).toContain('Decoy not listening since 16:41 UTC')
  expect(down).not.toContain('Serving now')
})

it('shows retained requests, even beyond the dashboard window, and offers the first session-capable test', () => {
  fixtureRequest('2026-10-02T18:00:00.000Z', 'unmatched', { status: 404 })
  fixtureRequest(time, 'openai', { operation: 'chat_completion' })
  fixtureRequest(time, 'mcp')
  const html = render(<TrafficFacts data={retainedTraffic()} sessions />)
  expect(html).toContain('data-kind="none-yet"')
  expect(html).toContain('3 requests reached the decoy since 2 Oct')
  expect(html).toContain('no first message yet')
  expect(html).toContain('Test Customer Support')
  expect(html).toContain('Mcp-Session-Id')
  expect(queryRequests(allRequests, now).count).toBe(3)
})

it('escapes the query in the no-match heading and never fabricates address facts', () => {
  const html = render(<NoSessionMatch q="<script>bad()</script>" total={4} days={9} scoped={false} />)
  expect(html).toContain('data-kind="no-match"')
  expect(html).toContain('&lt;script&gt;')
  expect(html).toContain('9 days')
  expect(html).not.toContain('This address sent')
  expect(html).not.toContain('Search events instead')
})

it('matches the address card to the exact peer including unrouted requests but not other prefixes', () => {
  fixtureRequest(time, 'unmatched', { status: 404 })
  fixtureRequest(time, 'mcp', { operation: 'request' })
  fixtureRequest(time, 'agent', { operation: 'message', correlation: 'test_hidden' })
  fixtureRequest('2026-12-01T00:00:00.000Z', 'unmatched', { status: 404 })
  database().exec("UPDATE events SET source='127.0.0.10' WHERE timestamp<'2026-12-02'")
  const facts = retainedTraffic('127.0.0.1')
  const filters = { ...allRequests, peer: '127.0.0.1' }
  const result = queryRequests(filters, now, undefined, true)
  expect(result.rows).toHaveLength(0)
  expect(result.count).toBe(2)
  expect(result.count).toBe(facts.stats.events)
  expect(facts.unrouted.requests).toBe(1)
  expect(facts.range).toEqual({ from: time, until: time })
  expect(queryRequests(filters, now).count).toBe(result.count)
})

it('follows the rendered removal and clear links to the advertised number of grouped events', () => {
  for (let i = 0; i < 16; i++) fixtureRequest(time, 'mcp', { operation: 'request' })
  fixtureRequest(time, 'openai', { status: 500 })
  fixtureRequest(time, 'unmatched', { status: 404 })
  fixtureRequest(time, 'agent', { operation: 'message', correlation: 'test_hidden' })
  fixtureRequest('2026-11-01T00:00:00.000Z', 'mcp', { status: 500 })
  const filters = eventListFilters({ lure: 'mcp', status: '5xx' })
  const result = queryRequests(filters, now)
  expect(result.relaxed).toEqual([
    { filter: 'lure', count: 1 },
    { filter: 'status', count: 16 },
    { filter: 'window', count: 1 },
    { filter: 'all', count: 19 },
  ])
  const html = render(
    <FilteredEvents
      filters={filters}
      relaxed={result.relaxed ?? []}
      inWindow={result.eventCount ?? 0}
      change={vi.fn()}
    />,
  )
  expect(html).toContain('data-kind="filtered"')
  expect(html).toContain('aria-label="Remove filter: Status: 5xx"')
  expect(html).toContain('16 events')
  expect(html).toContain('Clear all filters · 19 events')
  const links = [...html.matchAll(/href="([^"]+)"/g)]
  expect(links).toHaveLength(2)
  for (const [index, match] of links.entries()) {
    const url = new URL(match[1].replaceAll('&amp;', '&'), 'http://localhost')
    const search = normalizeRequests(getRouter().options.parseSearch!(url.search))
    const page = queryRequests(eventListFilters(search), now)
    expect(page.count).toBe(index === 0 ? 16 : 19)
    expect(page.relaxed).toBeUndefined()
  }
})

it('distinguishes hidden 404s and older traffic from a first run with the default filters', () => {
  const filters = eventListFilters({})
  fixtureRequest(time, 'unmatched', { status: 404 })
  fixtureRequest('2026-12-01T00:00:00.000Z', 'mcp')
  const page = queryRequests(filters, now)
  expect(page.count).toBe(0)
  expect(page.eventCount).toBe(1)
  expect(page.relaxed).toEqual([
    { filter: 'statuses', count: 1 },
    { filter: 'window', count: 1 },
    { filter: 'all', count: 2 },
  ])
  expect(queryRequests(filters, now, undefined, true).relaxed).toBeUndefined()
})

it('offers only clear all if removing any single filter would still return nothing', () => {
  fixtureRequest(time, 'unmatched', { status: 404 })
  const filters = eventListFilters({ q: 'nothing', methods: { mode: 'include', values: ['POST'] } })
  const result = queryRequests(filters, now)
  const html = render(<FilteredEvents filters={filters} relaxed={result.relaxed ?? []} inWindow={1} change={vi.fn()} />)
  expect(html).not.toContain('Remove “')
  expect(html).toContain('Clear all filters · 1 event')
})

it('uses the saved retention window without claiming a particular ID was purged', () => {
  const html = render(<Removed entity="Session" id="<b>12345long-id" />)
  expect(html).toContain('data-kind="removed"')
  expect(html).toContain('&lt;b&gt;12345')
  expect(html).toContain('Retention keeps 9 days')
  expect(html).toContain('or it never existed')
})

it('reports a failing list query with the server log ID and no empty result or server details', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  // MCP and completion transport rows have JSON expression indexes, so only an HTTP row can hold malformed metadata.
  fixtureRequest(time, 'agent')
  database().exec("UPDATE events SET request_meta='invalid'")
  const error = await Promise.resolve()
    .then(() => queryRequests(allRequests, now))
    .catch(tagServerError)
  const html = render(<ListError things="events" error={error} retry={vi.fn()} />)
  expect(html).toContain('role="alert"')
  expect(html).toContain('data-kind="error"')
  expect(html).toContain('Try again')
  expect(html).not.toContain('Waiting for')
  expect(html).not.toContain('invalid')
  const id = html.match(/err_[0-9a-f]{6}/)?.[0]
  expect(id).toBeTruthy()
  expect(log).toHaveBeenCalledWith(expect.stringContaining(String(id)), expect.any(SyntaxError))
})
