import { queryOptions, useMutation, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { type FormEvent, useRef, useState } from 'react'
import { Comparison } from '../components/Comparison'
import { EmptyState } from '../components/EmptyState'
import { formatTime } from '../components/Evidence'
import { LazyDetails } from '../components/LazyDetails'
import { ListError, ListRouteError } from '../components/ListError'
import { PageSkeleton } from '../components/PageSkeleton'
import { Select } from '../components/Select'
import { TextLink } from '../components/TextLink'
import { decoyCounts } from '../lib/decoys'
import { reviewSchema, type SavedRun } from '../lib/evaluation'
import { lures } from '../lib/lures'
import { refreshOperator } from '../lib/operator-cache'
import { addReview, getExperiments } from '../server/evaluation'

function experimentsQuery() {
  return queryOptions({
    queryKey: ['experiments'],
    queryFn: ({ signal }) => getExperiments({ signal }),
    staleTime: 30_000,
  })
}

export const Route = createFileRoute('/_operator/lures_/experiments')({
  pendingComponent: PageSkeleton,
  head: () => ({ meta: [{ title: 'Experiments · AgentPot' }] }),
  validateSearch: ({
    event,
    events,
    suite,
  }: Record<string, unknown>): { event?: number; events?: string; suite?: string } => ({
    suite: typeof suite === 'string' && /^[a-f0-9-]{36}$/.test(suite) ? suite : undefined,
    event: typeof event === 'number' && Number.isSafeInteger(event) && event > 0 ? event : undefined,
    events: typeof events === 'string' && /^\d{1,16}(,\d{1,16}){1,99}$/.test(events) ? events : undefined,
  }),
  gcTime: 0,
  loader: async ({ context }) => {
    if (import.meta.env.SSR) return
    await context.queryClient.ensureQueryData(experimentsQuery())
  },
  component: Experiments,
  errorComponent: ListRouteError,
})

function Experiments() {
  const query = useSuspenseQuery(experimentsQuery())
  const { runs } = query.data
  const { event, events, suite } = Route.useSearch()
  const selection = events ?? event
  const review = useRef<HTMLDetailsElement>(null)
  if (query.error) return <ListError things="experiment runs" error={query.error} retry={() => void query.refetch()} />
  return (
    <div className="report experiments">
      <header className="toolbar">
        <div>
          <TextLink to="/lures">Lures</TextLink> / <h1>Experiments</h1>
          <span className="toolbar-count">
            {runs.length} saved {runs.length === 1 ? 'run' : 'runs'}
          </span>
        </div>
      </header>
      {!runs.length && !selection && (
        <EmptyState
          kind="none-yet"
          title="No experiments yet"
          lead="Run Test all lures from the Lures page. Only reports are saved."
          primaryAction={
            <Link className="button button-primary" to="/lures">
              Go to Lures
            </Link>
          }
          secondaryActions={
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                if (!review.current) return
                review.current.hidden = false
                review.current.open = true
                review.current.querySelector('input')?.focus()
              }}
            >
              Review captured events
            </button>
          }
        />
      )}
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
      {runs.length > 0 && <Comparison key={suite} runs={runs} initialSuite={suite} />}
      {runs.length > 0 && (
        <section className="run-list" aria-labelledby="run-history">
          <h2 id="run-history">Run history</h2>
          <p className="caption">Up to 100 runs.</p>
          {runs.map((run) => (
            <RunDetails key={run.id} run={run} />
          ))}
        </section>
      )}
    </div>
  )
}

function ReviewForm({ event }: { event?: number | string }) {
  const { mutateAsync, isPending: pending } = useMutation({
    gcTime: 0,
    mutationFn: (data: ReturnType<typeof reviewSchema.parse>) => addReview({ data }),
    onSuccess: (id, _, __, { client }) => (id ? refreshOperator(client, 'experiments') : undefined),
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
        <Select name="method">
          <option value="manual">Manual review</option>
          <option value="control">Known benign control</option>
        </Select>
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
        <Select name="expected">
          <option value="interaction">Interaction</option>
          <option value="discovery">Discovery only</option>
        </Select>
      </label>
      <label>
        Disclosure against ground truth
        <Select name="disclosure">
          <option value="unreviewed">Not reviewed</option>
          <option value="none">No disclosure</option>
          <option value="match">Matches</option>
          <option value="mismatch">Differs</option>
        </Select>
      </label>
      <label>
        Protocol compatibility
        <Select name="compatibility">
          <option value="unreviewed">Not reviewed</option>
          <option value="pass">Pass</option>
          <option value="fail">Fail</option>
        </Select>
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
          #{run.id} · {/^[a-f0-9-]{36}$/.test(run.name) ? <bdi title={run.name}>{run.name.slice(0, 8)}</bdi> : run.name}{' '}
          · {run.lureName ?? lures[run.lure].name} {run.version && `v${run.version}`} · {run.method} ·{' '}
          {formatTime(run.timestamp)}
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
      {!!run.decoyRevisions?.length && (
        <>
          <dt>Decoy revisions</dt>
          <dd>{run.decoyRevisions.map((decoy) => `${decoy.name} v${decoy.version}`).join(' · ')}</dd>
        </>
      )}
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
        {!!metrics.rpcErrors && ` · ${metrics.rpcErrors} JSON-RPC`}
        {!!metrics.optionalStreams && ` · ${metrics.optionalStreams} optional streams declined (405)`}
      </dd>
      <dt>Interactions</dt>
      <dd>{metrics.interactions}</dd>
      {metrics.decoys && (
        <>
          <dt>Decoy activity</dt>
          <dd>{decoyCounts(metrics.decoys)}</dd>
        </>
      )}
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
