import { expect, it, vi } from 'vitest'
import { exportFilename } from './download'

it('timestamps each export in UTC with filesystem-safe millisecond precision', ({ onTestFinished }) => {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
  vi.setSystemTime(new Date('2026-12-20T01:02:03.004+01:00'))
  expect(exportFilename('agentpot-session', 'json')).toBe('agentpot-session-2026-12-20T00-02-03.004Z.json')
  vi.advanceTimersByTime(1)
  expect(exportFilename('agentpot-session', 'jsonl')).toBe('agentpot-session-2026-12-20T00-02-03.005Z.jsonl')
  expect(exportFilename('agentpot-analytics', 'csv')).toBe('agentpot-analytics-2026-12-20T00-02-03.005Z.csv')
})
