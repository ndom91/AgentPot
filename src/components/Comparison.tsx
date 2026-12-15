import { useState } from 'react'
import { groupRuns, metExpectation, summarize } from '../lib/comparison'
import { decoyCounts } from '../lib/decoys'
import type { SavedRun } from '../lib/evaluation'
import { lures } from '../lib/lures'
import { formatTime } from './Evidence'
import { LazyDetails } from './LazyDetails'
import { Select } from './Select'
import { Hint } from './Tooltip'

function fraction({ matched, assessed }: { matched: number; assessed: number }) {
  return assessed ? `${matched}/${assessed}` : '—'
}

export function Comparison({ runs, initialSuite }: { runs: SavedRun[]; initialSuite?: string }) {
  const [scope, setScope] = useState(initialSuite ?? 'all')
  const suites = new Map<string, string>()
  for (const run of runs) {
    if (run.suite && !suites.has(run.suite)) suites.set(run.suite, formatTime(run.timestamp))
  }
  const current = scope === 'reviews' || suites.has(scope) ? scope : 'all'
  const selected = runs.filter(
    (run) => current === 'all' || (current === 'reviews' ? !run.suite : run.suite === current),
  )
  const totals = summarize(selected)
  const exceptions = selected.filter(
    (run) => run.compatibility === 'fail' || run.disclosure === 'mismatch' || metExpectation(run) === false,
  )
  return (
    <section className="comparison" aria-labelledby="comparison-title">
      <div className="comparison-header">
        <h2 id="comparison-title">Compare results</h2>
        <label>
          Reports
          <Select value={current} onChange={(event) => setScope(event.target.value)}>
            <option value="all">All saved runs</option>
            <option value="reviews">Operator reviews</option>
            {[...suites].map(([id, time]) => (
              <option key={id} value={id}>
                Suite · {time}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {!selected.length ? (
        <p>No reports in this selection.</p>
      ) : (
        <>
          <table className="event-table session-table">
            <thead>
              <tr>
                <th scope="col">Lure / method</th>
                <th scope="col">Runs</th>
                <th scope="col">Discovery</th>
                <th scope="col">Engaged</th>
                <th scope="col">
                  <Hint label="Behavior matched the test case.">Expected</Hint>
                </th>
                <th scope="col">Disclosed</th>
                <th scope="col">
                  <Hint label="Correct disclosures among those assessed.">Matched</Hint>
                </th>
                <th scope="col">Compatible</th>
              </tr>
            </thead>
            <tbody>
              {groupRuns(selected).map((group) => (
                <tr key={group.key}>
                  <th scope="row">
                    {group.lureName ?? lures[group.lure].name} {group.version && `v${group.version}`} · {group.method}
                    {group.method === 'control' && (group.synthetic ? ' (suite)' : ' (review)')}
                    {group.decoyRevisions?.map((decoy) => (
                      <div className="caption" key={decoy.id}>
                        {decoy.name} v{decoy.version}
                      </div>
                    ))}
                  </th>
                  <td data-label="Runs">{group.count}</td>
                  <td data-label="Discovery">{fraction(group.discovery)}</td>
                  <td data-label="Engaged">{fraction(group.engaged)}</td>
                  <td data-label="Expected">{fraction(group.expected)}</td>
                  <td data-label="Disclosed">{fraction(group.disclosed)}</td>
                  <td data-label="Matched">{fraction(group.matched)}</td>
                  <td data-label="Compatible">{fraction(group.compatible)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            {totals.interactions} interactions
            {totals.followUps !== null && ` · ${totals.followUps} HTTP follow-up turns`}
          </p>
          {totals.controlSignals.assessed > 0 && (
            <p>
              Benign controls with interactions: {fraction(totals.controlSignals)}. These would be false positives if
              every interaction were flagged.
            </p>
          )}
          {exceptions.length > 0 && (
            <p>
              Unexpected behavior, disclosure mismatch or protocol failure:{' '}
              {exceptions.map((run) => (
                <a key={run.id} href={`#run-${run.id}`}>
                  #{run.id}{' '}
                </a>
              ))}
            </p>
          )}
        </>
      )}
      {selected.length > 1 && <Pair key={current} runs={selected} />}
    </section>
  )
}

function Pair({ runs }: { runs: SavedRun[] }) {
  const [a, setA] = useState(runs[0].id)
  const [b, setB] = useState(runs[1].id)
  const left = runs.find((run) => run.id === a) ?? runs[0]
  const right = runs.find((run) => run.id === b && b !== left.id) ?? (left.id === runs[0].id ? runs[1] : runs[0])
  return (
    <LazyDetails summary="Compare two saved runs">
      <PairControls runs={runs} left={left} right={right} setA={setA} setB={setB} />
    </LazyDetails>
  )
}

function PairControls({
  runs,
  left,
  right,
  setA,
  setB,
}: {
  runs: SavedRun[]
  left: SavedRun
  right: SavedRun
  setA: (id: number) => void
  setB: (id: number) => void
}) {
  return (
    <div className="run-pair">
      {[left, right].map((run, index) => (
        <div key={index === 0 ? 'left' : 'right'}>
          <label>
            Run {index === 0 ? 'A' : 'B'}
            <Select value={run.id} onChange={(event) => (index === 0 ? setA : setB)(Number(event.target.value))}>
              {runs.map((item) => (
                <option key={item.id} value={item.id} disabled={item.id === (index === 0 ? right.id : left.id)}>
                  #{item.id} · {item.name} · {item.lureName ?? lures[item.lure].name}
                </option>
              ))}
            </Select>
          </label>
          <p>
            {run.client} · {run.method}
          </p>
          <p className="caption">{run.scenario}</p>
          <p>
            Expected: {run.expected} · Discovery:{' '}
            {run.metrics.discovery === null ? 'unknown' : run.metrics.discovery ? 'yes' : 'no'}
          </p>
          <p>
            {run.metrics.requests} requests · {run.metrics.errors} errors · {run.metrics.interactions} interactions
          </p>
          {run.metrics.followUps !== null && <p>Follow-up turns: {run.metrics.followUps}</p>}
          {run.metrics.decoys && <p>{decoyCounts(run.metrics.decoys)}</p>}
          {!!run.decoyRevisions?.length && (
            <p>{run.decoyRevisions.map((decoy) => `${decoy.name} v${decoy.version}`).join(' · ')}</p>
          )}
          {run.lure === 'openai' && <p>Streaming: {run.metrics.streaming}</p>}
          {run.lure === 'mcp' && <p>Tools: {run.metrics.tools.join(', ') || 'None'}</p>}
          <p>
            Disclosure: {run.disclosure} · Compatibility: {run.compatibility}
          </p>
        </div>
      ))}
    </div>
  )
}
