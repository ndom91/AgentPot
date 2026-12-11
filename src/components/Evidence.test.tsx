import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Event } from '../server/events.mjs'
import { Evidence } from './Evidence'

const event: Event = {
  id: 1,
  timestamp: '2026-01-02T03:04:05.123Z',
  lure: 'agent',
  operation: 'message',
  source: '127.0.0.1',
  correlation: 'conversation',
  detail: '',
  evidence: null,
  capture_status: 'captured',
  http_method: null,
  http_path: null,
  http_status: null,
  request_bytes: null,
  response_bytes: null,
  duration_ms: null,
  http_outcome: null,
}

describe('Evidence', () => {
  it('renders visitor HTML and markdown as inert text', () => {
    const markup = renderToStaticMarkup(
      <Evidence
        event={{
          ...event,
          evidence: JSON.stringify({ visitor_message: '<script>alert(1)</script> **hello**', response: 'A question' }),
        }}
      />,
    )
    expect(markup).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(markup).toContain('**hello**')
    expect(markup).not.toContain('<script>')
    expect(markup).toContain('Visitor')
    expect(markup).toContain('Decoy')
  })

  it('shows truncated malformed evidence as text', () => {
    const markup = renderToStaticMarkup(
      <Evidence event={{ ...event, evidence: '<b>[TRUNCATED]', capture_status: 'truncated' }} />,
    )
    expect(markup).toContain('truncated')
    expect(markup).toContain('&lt;b&gt;[TRUNCATED]')
    expect(markup).not.toContain('<b>')
  })
})
