import { describe, expect, it } from 'vitest'
import { decoyDetails, decoySchema, decoyTemplate } from './decoys'
import { decoySlot, template, withDecoy } from './lure-config'

describe('decoy editing', () => {
  it('only requires a report when it can be served', () => {
    const artifact = { ...decoyTemplate('artifact'), report: '  ' }
    expect(decoySchema.safeParse({ ...artifact, linked: false }).success).toBe(true)
    for (const draft of [artifact, { ...decoyTemplate('resource'), report: '' }]) {
      expect(decoySchema.safeParse(draft).error?.issues[0].path).toEqual(['report'])
    }
  })

  it('disambiguates identical defaults without showing report text', () => {
    const items = (['artifact', 'resource', 'canary', 'artifact'] as const).map((kind) => ({
      ...decoyTemplate(kind),
      id: crypto.randomUUID(),
    }))
    const details = decoyDetails(items)
    expect(details[items[0].id]).toContain('support-staging')
    expect(details[items[0].id]).not.toBe(details[items[3].id])
    expect(details[items[1].id]).toContain('Ticket #482')
    expect(details[items[2].id]).toBe('60 min · Export status')
    expect(Object.values(details).join(' ')).not.toContain('final batch')
  })

  it('gives actionable text for an empty label or invalid expiry', () => {
    const result = decoySchema.safeParse({ ...decoyTemplate('canary'), label: ' ', minutes: 0 })
    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      'Enter a single line of text.',
      'Enter a whole number from 1 to 1,440.',
    ])
  })
})

describe('attachment drafts', () => {
  it('only offers compatible lures', () => {
    expect(decoySlot('mcp', 'artifact')).toBeUndefined()
    expect(decoySlot('http', 'resource')).toBeUndefined()
    expect(decoySlot('http', 'artifact')).toBe('decoyId')
    expect(decoySlot('mcp', 'resource')).toBe('decoyId')
    expect(decoySlot('openai', 'canary')).toBeUndefined()
    expect(decoySlot('a2a', 'canary')).toBeUndefined()
  })

  it('preselects without mutating the saved lure or replacing a different slot', () => {
    const saved = template('http')
    const artifact = { ...decoyTemplate('artifact'), id: crypto.randomUUID() }
    const canary = { ...decoyTemplate('canary'), id: crypto.randomUUID() }
    const draft = withDecoy(withDecoy(saved, artifact), canary)
    expect(draft.config).toMatchObject({ decoyId: artifact.id, canaryId: canary.id })
    expect(saved.config).not.toHaveProperty('decoyId')
    expect(withDecoy(draft, decoyTemplate('resource'))).toBe(draft)
  })
})
