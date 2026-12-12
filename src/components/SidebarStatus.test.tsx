import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { heartbeatInterval, listenerState, nextPurge, shortDuration } from '../lib/listener'
import { limits } from '../lib/lures'
import { endpointBases } from '../server/deployment'
import { Capture, Decoy } from './SidebarStatus'

const now = Date.parse('2026-12-12T13:09:18Z')
const decoy = {
  address: '127.0.0.1:8081',
  started: now - 1200000,
  seen: now - 4000,
  stopped: null,
  fresh: true,
  uptime: 1196,
  last_error: null,
}
const policy = { days: 7, maxEvents: 10000, content: true }

it('distinguishes a missed heartbeat from a stopped or unreadable listener', () => {
  const boundary = { ...decoy, seen: now - 3 * heartbeatInterval }
  expect(listenerState(boundary, now)).toBe('listening')
  expect(listenerState(boundary, now + 1)).toBe('late')
  expect(listenerState({ ...decoy, stopped: now }, now)).toBe('down')
  expect(listenerState(null, now)).toBe('unavailable')
})

it.each([
  [4, '4 s'],
  [60, '1 min'],
  [1255, '20 min'],
  [3600, '1 h'],
  [172801, '2 d'],
] as const)('formats %i seconds as %s', (seconds, expected) => {
  expect(shortDuration(seconds * 1000)).toBe(expected)
})

it('keeps scheduled purges aligned with startup across midnight', () => {
  const start = Date.parse('2026-12-11T22:17:30Z')
  expect(new Date(nextPurge(start, now)).toISOString()).toBe('2026-12-12T13:17:30.000Z')
})

it('warns only above 80% of the event cap', () => {
  const bar = (count: number) => renderToStaticMarkup(<Capture eventCount={count} policy={policy} />)
  expect(bar(8000)).toContain('var(--fg-300)')
  expect(bar(8001)).toContain('var(--warn)')
})

it('shows the body limit only in Limits and keeps times out of the status announcement', () => {
  const html = renderToStaticMarkup(
    <>
      <Decoy
        listener={{ now, decoy, operator: '127.0.0.1:5173', proxied: false, base: endpointBases(decoy.address) }}
      />
      <Capture eventCount={80} policy={policy} />
    </>,
  )
  expect(html.replace(/<details.*?<\/details>/s, '')).not.toContain(`${limits.maxBody / 1024} KiB`)
  expect(html).toMatch(/<summary>.*KiB.*<\/summary>/)
  expect(html).toMatch(/role="status"[^>]*><span>Listening<\/span><\/p>/)
  expect(html).toContain('up 20 min')
  expect(html).toContain('4 s ago')
  expect(html).toContain(`title="${new Date(decoy.seen).toISOString()}"`)
})

it('shows configured proxy hosts rather than internal addresses', () => {
  const base = { openai: 'https://llm.example.com', mcp: 'https://mcp.example.com', http: null }
  const html = renderToStaticMarkup(
    <Decoy listener={{ now, decoy, operator: 'https://console.example.com', proxied: true, base }} />,
  )
  expect(html).toContain('>llm.example.com<')
  expect(html).toContain('>mcp.example.com<')
  expect(html).toContain('>console.example.com<')
  expect(html).not.toContain(decoy.address)
})
