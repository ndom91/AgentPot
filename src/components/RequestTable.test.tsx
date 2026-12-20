import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { allRequests } from '../lib/requests'
import { fixtureRequest, fixtureTime } from '../server/overview.fixtures'
import { queryRequests } from '../server/requests'
import { RequestTable } from './RequestTable'
import { ListenerContext } from './SidebarStatus'

it('shows the configured HTTP and MCP hostnames in muted text after their lure names', ({ onTestFinished }) => {
  vi.stubEnv('AGENTPOT_DB', ':memory:')
  onTestFinished(() => {
    vi.unstubAllEnvs()
  })
  const now = fixtureTime.getTime()
  const base = {
    http: 'https://agent.example.com',
    mcp: 'https://mcp.example.com',
    openai: 'https://llm.example.com',
    a2a: null,
  }
  fixtureRequest(fixtureTime.toISOString(), 'agent', { operation: 'discovery' })
  fixtureRequest(fixtureTime.toISOString(), 'mcp')
  const requests = queryRequests(allRequests, now)
  const rows = requests.rows.map((row) => ({
    ...row,
    label: row.lure === 'agent' ? 'Customer Support' : 'Task Review Server',
  }))
  const html = renderToStaticMarkup(
    <ListenerContext value={{ now, base, proxied: true, decoy: null, operator: null }}>
      <RequestTable rows={rows} days={requests.days ?? {}} same={requests.same ?? {}} choose={() => {}} />
    </ListenerContext>,
  )
  expect(html).toContain('Customer Support<span class="muted"> agent.example.com</span>')
  expect(html).toContain('Task Review Server<span class="muted"> mcp.example.com</span>')
})
