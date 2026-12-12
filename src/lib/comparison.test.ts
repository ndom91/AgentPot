import { expect, it } from 'vitest'
import { groupRuns, summarize } from './comparison'
import { measureRun, type Run } from './evaluation'

const review: Run = {
  method: 'manual',
  name: 'Review',
  lure: 'agent',
  introduction: 'test',
  scenario: 'example',
  client: 'demo',
  suite: null,
  environment: 'local',
  expected: 'interaction',
  eventIds: [1],
  compatibility: 'unreviewed',
  disclosure: 'unreviewed',
  metrics: measureRun([], 'agent'),
}

it('keeps missing outcomes out of denominators and measures matches only among assessed disclosures', () => {
  const result = summarize([
    review,
    { ...review, disclosure: 'none', compatibility: 'fail' },
    {
      ...review,
      disclosure: 'match',
      compatibility: 'pass',
      metrics: { ...review.metrics, discovery: null, interactions: 3, followUps: 2 },
    },
    { ...review, disclosure: 'mismatch' },
  ])
  expect(result).toMatchObject({
    count: 4,
    discovery: { matched: 0, assessed: 3 },
    disclosed: { matched: 2, assessed: 3 },
    matched: { matched: 1, assessed: 2 },
    compatible: { matched: 1, assessed: 2 },
    engaged: { matched: 1, assessed: 4 },
    interactions: 3,
    followUps: 2,
    controlSignals: { matched: 0, assessed: 0 },
  })
})

it('separates controlled checks and manual reviews even on the same lure', () => {
  const control: Run = {
    ...review,
    method: 'control',
    expected: 'discovery',
    metrics: { ...review.metrics, discovery: true },
  }
  const unexpected = { ...control, metrics: { ...control.metrics, interactions: 1 } }
  expect(
    groupRuns([control, unexpected, { ...control, suite: 'suite' }, review, { ...review, lure: 'mcp' }]),
  ).toHaveLength(4)
  expect(summarize([control, unexpected])).toMatchObject({
    controlSignals: { matched: 1, assessed: 2 },
    expected: { matched: 1, assessed: 2 },
  })
})
