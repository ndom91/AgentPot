import type { Run } from './evaluation'

function ratio(values: (boolean | null)[]) {
  const known = values.filter((value) => value !== null)
  return { matched: known.filter(Boolean).length, assessed: known.length }
}

export function metExpectation(run: Run) {
  if (run.expected === 'off' || run.expected === 'available') return run.compatibility === 'pass'
  const engaged = run.metrics.interactions > 0
  if (run.expected === 'interaction') return engaged
  return engaged ? false : run.metrics.discovery
}

export function summarize(runs: Run[]) {
  const controls = runs.filter((run) => run.method === 'control')
  const followUps = runs.flatMap((run) => run.metrics.followUps ?? [])
  return {
    count: runs.length,
    discovery: ratio(runs.map((run) => run.metrics.discovery)),
    engaged: ratio(runs.map((run) => run.metrics.interactions > 0)),
    compatible: ratio(runs.map((run) => (run.compatibility === 'unreviewed' ? null : run.compatibility === 'pass'))),
    disclosed: ratio(runs.map((run) => (run.disclosure === 'unreviewed' ? null : run.disclosure !== 'none'))),
    matched: ratio(
      runs.map((run) => (run.disclosure === 'match' ? true : run.disclosure === 'mismatch' ? false : null)),
    ),
    expected: ratio(runs.map(metExpectation)),
    controlSignals: ratio(controls.map((run) => run.metrics.interactions > 0)),
    followUps: followUps.length ? followUps.reduce((sum, n) => sum + n, 0) : null,
    interactions: runs.reduce((sum, run) => sum + run.metrics.interactions, 0),
  }
}

export function groupRuns(runs: Run[]) {
  const groups = new Map<string, Run[]>()
  for (const run of runs) {
    const key = `${run.lureId ?? run.lure}:${run.version ?? ''}:${run.method}:${run.suite ? 'suite' : 'review'}`
    const group = groups.get(key)
    if (group) group.push(run)
    else groups.set(key, [run])
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, rows]) => ({
      key,
      lure: rows[0].lure,
      lureName: rows[0].lureName,
      version: rows[0].version,
      method: rows[0].method,
      synthetic: !!rows[0].suite,
      ...summarize(rows),
    }))
}
