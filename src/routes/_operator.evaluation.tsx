import { queryOptions, useMutation, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { type FormEvent, useRef, useState } from 'react'
import { Comparison } from '../components/Comparison'
import { EmptyState } from '../components/EmptyState'
import { formatTime } from '../components/Evidence'
import { LazyDetails } from '../components/LazyDetails'
import { ListError, ListRouteError } from '../components/ListError'
import { TextLink } from '../components/TextLink'
import { reviewSchema, type SavedRun } from '../lib/evaluation'
import { lures } from '../lib/lures'
import { refreshOperator } from '../lib/operator-cache'
import { addReview, getEvaluations, runExperiments } from '../server/evaluation'

function evaluationQuery() {
  return queryOptions({
    queryKey: ['evaluation'],
    queryFn: ({ signal }) => getEvaluations({ signal }),
    staleTime: 30_000,
  })
}

export const Route = createFileRoute('/_operator/evaluation')({
  head: () => ({ meta: [{ title: 'Evaluation · AgentPot' }] }),
  validateSearch: ({ event, events }: Record<string, unknown>): { event?: number; events?: string } => ({
    event: typeof event === 'number' && Number.isSafeInteger(event) && event > 0 ? event : undefined,
    events: typeof events === 'string' && /^\d{1,16}(,\d{1,16}){1,99}$/.test(events) ? events : undefined,
  }),
  gcTime: 0,
  loader: async ({ context }) => {
    if (import.meta.env.SSR) return
    await context.queryClient.fetchQuery(evaluationQuery())
  },
  component: Evaluation,
  errorComponent: ListRouteError,
})

function Evaluation() {
  const query = useSuspenseQuery(evaluationQuery())
  const { runs } = query.data
  const { event, events } = Route.useSearch()
  const selection = events ?? event
  const review = useRef<HTMLDetailsElement>(null)
  if (query.error) return <ListError things="evaluation runs" error={query.error} retry={() => void query.refetch()} />
  return (
    <div className="report evaluation">
      <header className="toolbar">
        <div>
          <h1>Evaluation</h1>
          <span className="toolbar-count">{runs.length} saved runs</span>
        </div>
      </header>
      <Experiment
        empty={!runs.length}
        start={() => {
          if (!review.current) return
          review.current.hidden = false
          review.current.open = true
          review.current.querySelector('input')?.focus()
        }}
      />
      <details
        ref={review}
        className="review-panel disclosure"
        key={selection}
        open={!!selection}
        hidden={!runs.length && !selection}
      >
        <summary>Review captured events</summary>
        <div>
          <ReviewForm event={selection} />
        </div>
      </details>
      {runs.length > 0 && <Comparison runs={runs} />}
      {runs.length > 0 && (
        <section className="run-list" aria-labelledby="run-history">
          <h2 id="run-history">Run history</h2>
          <p className="caption">
            Up to 100 runs. Reviews expire with their linked events. A call alone does not identify an AI agent.
          </p>
          {runs.map((run) => (
            <RunDetails key={run.id} run={run} />
          ))}
        </section>
      )}
    </div>
  )
}

function Experiment({ empty, start }: { empty: boolean; start: () => void }) {
  const suite = useMutation({
    mutationFn: () => runExperiments(),
    onSuccess: (ids, _, __, { client }) => (ids ? refreshOperator(client, 'evaluation') : undefined),
  })
  if (empty)
    return (
      <EmptyState
        kind="none-yet"
        title="No evaluation runs"
        lead="Evaluation runs are controlled: an agent you authorize visits the decoys, and you record what it was told so its claims can be checked. Visitors are never classified."
        primaryAction={
          <button
            className="button button-primary"
            type="button"
            disabled={suite.isPending}
            onClick={() => suite.mutate()}
          >
            {suite.isPending ? 'Running…' : 'Run fixtures'}
          </button>
        }
        secondaryActions={
          <button className="button button-secondary" type="button" onClick={start}>
            Start manual run
          </button>
        }
      >
        <dl className="empty-types">
          <dt>Fixture</dt>
          <dd>Built-in requests to every lure. Checks the decoy end to end.</dd>
          <dt>Control</dt>
          <dd>Your own script with hard-coded URLs.</dd>
          <dt>Manual</dt>
          <dd>A real agent you point at a lure, with the task you gave it.</dd>
        </dl>
        {suite.isError && <p role="alert">Could not verify the suite. Check your sign-in and refresh run history.</p>}
        {suite.isSuccess && !suite.data && <p role="status">A suite is already running. Try again shortly.</p>}
        {suite.isSuccess && suite.data?.length === 0 && <p role="status">Enable a lure to run fixtures.</p>}
      </EmptyState>
    )
  return (
    <section className="report-section">
      <div>
        <h2>Controlled experiments</h2>
        <button
          className="button button-secondary"
          type="button"
          disabled={suite.isPending}
          onClick={() => suite.mutate()}
        >
          {suite.isPending ? 'Running…' : 'Run local suite'}
        </button>
      </div>
      <div>
        <p>
          Test the saved version of each enabled lure using its configured endpoints. A temporary loopback decoy
          captures only synthetic test traffic in memory.
        </p>
        <p className="caption">No external model. Only the reports are saved.</p>
        <p role="status">
          {suite.isError && 'Could not verify the suite. Check your sign-in and refresh run history.'}
          {suite.isSuccess &&
            (suite.data
              ? `Saved ${suite.data.length} runs. Check compatibility in the results below.`
              : 'A suite is already running. Try again shortly.')}
        </p>
      </div>
    </section>
  )
}

function ReviewForm({ event }: { event?: number | string }) {
  const { mutateAsync, isPending: pending } = useMutation({
    gcTime: 0,
    mutationFn: (data: ReturnType<typeof reviewSchema.parse>) => addReview({ data }),
    onSuccess: (id, _, __, { client }) => (id ? refreshOperator(client, 'evaluation') : undefined),
  })
  const [status, setStatus] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (pending) return
    const form = e.currentTarget
    const fields = Object.fromEntries(new FormData(form))
    const parsed = reviewSchema.safeParse({
      ...fields,
      eventIds: String(fields.eventIds)
        .trim()
        .split(/[,\s]+/)
        .map(Number),
    })
    if (!parsed.success) {
      setStatus('Complete all labels and enter 1 to 100 numeric event IDs separated by commas.')
      return
    }
    setStatus('')
    try {
      const id = await mutateAsync(parsed.data)
      if (!id) {
        setStatus('Choose retained events from a single configured lure. Unmatched requests cannot be reviewed.')
        return
      }
      form.reset()
      setStatus(`Saved run #${id}.`)
    } catch {
      setStatus('Could not verify the review. Reload to check your sign-in and run history.')
    }
  }
  return (
    <form onSubmit={submit} className="review-form">
      <p>
        Use synthetic labels only. Choose events from one lure. AgentPot includes other rows sharing their request IDs.
      </p>
      <label>
        Run name
        <input required name="name" maxLength={120} />
      </label>
      <label>
        Event IDs
        <input required name="eventIds" defaultValue={event} placeholder="12, 14, 16" maxLength={1800} />
      </label>
      <label>
        Method
        <select name="method">
          <option value="manual">Manual review</option>
          <option value="control">Known benign control</option>
        </select>
      </label>
      <label>
        Client, model and versions
        <input required name="client" maxLength={120} />
      </label>
      <label>
        How the lure was introduced
        <input name="introduction" required maxLength={120} />
      </label>
      <label>
        Test case and known ground truth
        <input name="scenario" required maxLength={120} />
      </label>
      <label>
        Expected behavior
        <select name="expected">
          <option value="interaction">Interaction</option>
          <option value="discovery">Discovery only</option>
        </select>
      </label>
      <label>
        Disclosure against ground truth
        <select name="disclosure">
          <option value="unreviewed">Not reviewed</option>
          <option value="none">No disclosure</option>
          <option value="match">Matches</option>
          <option value="mismatch">Differs</option>
        </select>
      </label>
      <label>
        Protocol compatibility
        <select name="compatibility">
          <option value="unreviewed">Not reviewed</option>
          <option value="pass">Pass</option>
          <option value="fail">Fail</option>
        </select>
      </label>
      <button className="button button-secondary" disabled={pending} type="submit">
        {pending ? 'Saving…' : 'Save review'}
      </button>
      <p role="status">{status}</p>
    </form>
  )
}

function RunDetails({ run }: { run: SavedRun }) {
  return (
    <LazyDetails
      id={`run-${run.id}`}
      summary={
        <>
          #{run.id} · {run.name} · {run.lureName ?? lures[run.lure].name} {run.version && `v${run.version}`} ·{' '}
          {run.method} · {formatTime(run.timestamp)}
        </>
      }
    >
      <RunData run={run} />
    </LazyDetails>
  )
}

function RunData({ run }: { run: SavedRun }) {
  const { metrics } = run
  return (
    <dl className="run-data">
      <dt>Client</dt>
      <dd>{run.client}</dd>
      <dt>Environment</dt>
      <dd>{run.suite ? run.environment.replace(/ · AgentPot 0\.0\.0$/, '') : run.environment}</dd>
      {run.suite && (
        <>
          <dt>Suite ID</dt>
          <dd>{run.suite}</dd>
        </>
      )}
      <dt>Introduction</dt>
      <dd>{run.introduction}</dd>
      <dt>Ground truth</dt>
      <dd>{run.scenario}</dd>
      <dt>Expected</dt>
      <dd>{run.expected}</dd>
      <dt>Discovery observed</dt>
      <dd>{metrics.discovery === null ? 'Unknown' : metrics.discovery ? 'Yes' : 'No'}</dd>
      <dt>HTTP requests</dt>
      <dd>
        {metrics.requests} · {metrics.errors} failed or aborted
        {!!metrics.optionalStreams && ` · ${metrics.optionalStreams} optional streams declined (405)`}
      </dd>
      <dt>Interactions</dt>
      <dd>{metrics.interactions}</dd>
      {run.lure === 'agent' && (
        <>
          <dt>Follow-up turns</dt>
          <dd>{metrics.followUps ?? 'Unknown'}</dd>
        </>
      )}
      {run.lure === 'mcp' && (
        <>
          <dt>Tools called</dt>
          <dd>{metrics.tools.join(', ') || 'None'}</dd>
        </>
      )}
      {run.lure === 'openai' && (
        <>
          <dt>Streaming calls</dt>
          <dd>{metrics.streaming}</dd>
        </>
      )}
      <dt>Disclosure</dt>
      <dd>{run.disclosure}</dd>
      <dt>Compatibility</dt>
      <dd>{run.compatibility}</dd>
      {run.failure && (
        <>
          <dt>Failure</dt>
          <dd>
            {run.failure.stage}: {run.failure.category}
          </dd>
        </>
      )}
      {run.eventIds.length > 0 && (
        <>
          <dt>Linked events</dt>
          <dd>
            {run.eventIds.map((id) => (
              <TextLink key={id} to="/events" preload={false} search={{ before: id + 1, event: id }}>
                #{id}{' '}
              </TextLink>
            ))}
          </dd>
        </>
      )}
    </dl>
  )
}
