import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { EventEvidence } from '../server/events.mjs'
import { MarkedText } from './Conversation'
import { Evidence } from './Evidence'

const event: EventEvidence = {
  id: 1,
  timestamp: '2026-01-02T03:04:05.123Z',
  lure: 'agent',
  evidence: null,
  capture_status: 'captured',
}

describe('Evidence', () => {
  it('escapes markup both inside and outside stored highlight spans', () => {
    const text = '<img src=x> <script>alert(1)</script>'
    const html = renderToStaticMarkup(
      <MarkedText
        turn={{
          text,
          capture: 'captured',
          mentions: [{ kind: 'Stated task', value: text.slice(0, 11), count: 1, offsets: [[0, 11]] }],
        }}
      />,
    )
    expect(html).toContain('<mark>&lt;img src=x&gt;</mark>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toMatch(/<(img|script)/)
  })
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
