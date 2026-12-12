import { queryOptions, useMutation, useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { ConfirmDialog } from '../components/Dialogs'
import { formatTime } from '../components/Evidence'
import { refreshOperator } from '../lib/operator-cache'
import { maxRetainedEvents } from '../lib/retention'
import { getRetention, updateRetention } from '../server/retention'
import type { Change, Review } from '../server/retention-store'

function retentionQuery() {
  return queryOptions({ queryKey: ['retention'], queryFn: ({ signal }) => getRetention({ signal }), staleTime: 30_000 })
}

export const Route = createFileRoute('/_operator/retention')({
  head: () => ({ meta: [{ title: 'Retention · AgentPot' }] }),
  gcTime: 0,
  loader: async ({ context }) => {
    if (import.meta.env.SSR) return
    await context.queryClient.fetchQuery(retentionQuery())
  },
  component: Retention,
})

function eventCount(count: number) {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'event' : 'events'}`
}

function Retention() {
  const { policy, snapshot, storage } = useSuspenseQuery(retentionQuery()).data
  const empty = !snapshot.count && !snapshot.runs
  const [change, setChange] = useState<Change>()
  const [notice, setNotice] = useState('')
  function open(next: Change) {
    setNotice('')
    setChange(next)
  }
  return (
    <div className="retention">
      <header className="toolbar">
        <div>
          <h1>Retention</h1>
          <span className="toolbar-count">{eventCount(snapshot.count)} stored</span>
        </div>
      </header>
      <div className="retention-columns">
        <div>
          <section>
            <h2>Keep</h2>
            <form
              key={snapshot.revision}
              onSubmit={(event) => {
                event.preventDefault()
                const data = new FormData(event.currentTarget)
                open({
                  kind: 'limits',
                  limits: {
                    days: Number(data.get('days')),
                    maxEvents: Number(data.get('maxEvents')),
                    maxMiB: Number(data.get('maxMiB')),
                  },
                })
              }}
            >
              <div className="retention-limits">
                <label>
                  Retention window
                  <span>
                    <input type="number" name="days" required min={1} max={365} defaultValue={policy.days} /> days
                  </span>
                </label>
                <label>
                  Event cap
                  <span>
                    <input
                      type="number"
                      name="maxEvents"
                      required
                      min={2}
                      max={maxRetainedEvents}
                      defaultValue={policy.maxEvents}
                    />{' '}
                    events
                  </span>
                </label>
                <label>
                  Evidence cap
                  <span>
                    <input type="number" name="maxMiB" required min={1} max={512} defaultValue={policy.maxMiB} /> MiB
                  </span>
                </label>
              </div>
              {policy.maxEvents < 2 && <p>Raise the event cap to at least 2 to allow HTTP follow-ups.</p>}
              <button className="button button-secondary" type="submit">
                Review limits…
              </button>
            </form>
            <p>
              Older events are removed to meet all three limits. Cleanup runs when limits change, at startup, hourly and
              on each new event.
            </p>
          </section>
          <section>
            <h2>Capture</h2>
            <p>
              <strong>{policy.content ? 'Metadata and content' : 'Metadata only'}</strong>
            </p>
            <p>
              {policy.content
                ? 'AgentPot redacts values in credential-named JSON fields and marks truncated content.'
                : 'New events exclude message content. Changing capture mode does not remove previously stored content.'}
            </p>
            <p className="capture-warning">Free text is not scanned for credentials or personal information.</p>
          </section>
          <section>
            <h2>Delete now</h2>
            <p>{empty ? 'No events to delete.' : `${eventCount(snapshot.count)} · ${snapshot.runs} evaluation runs`}</p>
            <form
              className="retention-limits"
              onSubmit={(event) => {
                event.preventDefault()
                open({ kind: 'before', date: String(new FormData(event.currentTarget).get('date')) })
              }}
            >
              <label>
                Before midnight (UTC)
                <span>
                  <input type="date" name="date" required disabled={empty} />
                </span>
              </label>
              <button className="button button-danger" type="submit" disabled={empty}>
                Delete before…
              </button>
            </form>
            <button
              type="button"
              className="button button-danger"
              disabled={empty}
              onClick={() => open({ kind: 'all' })}
            >
              Delete everything…
            </button>
          </section>
          <p role="status">{notice}</p>
          {change && (
            <ReviewDialog
              change={change}
              close={(message) => {
                setChange(undefined)
                setNotice(message)
              }}
            />
          )}
        </div>
        <div>
          <section>
            <h2>What is stored</h2>
            <dl>
              <dt>HTTP requests</dt>
              <dd>
                Time, peer address, method, recognized path, status, outcome, duration and measured body sizes when
                available.
              </dd>
              <dt>Interactions</dt>
              <dd>
                Lure, operation, request ID and conversation or completion ID when available. Requests and interactions
                count separately.
              </dd>
              {policy.content && (
                <>
                  <dt>Captured content</dt>
                  <dd>Visitor messages, selected model prompts, MCP tool arguments and synthetic responses.</dd>
                </>
              )}
              <dt>Visitor metadata</dt>
              <dd>
                Selected browser, content, transport and MCP headers and protocol fields, even in metadata-only mode.
              </dd>
              <dt>Discarded</dt>
              <dd>Other headers, query strings and unrecognized paths.</dd>
            </dl>
          </section>
          <section>
            <h2>Storage</h2>
            <dl className="capture-details">
              <div>
                <dt>Stored evidence</dt>
                <dd>{storage.evidenceBytes.toLocaleString('en-US')} bytes</dd>
              </div>
              <div>
                <dt>SQLite database</dt>
                <dd>{storage.databaseBytes?.toLocaleString('en-US') ?? 'Unknown'} bytes</dd>
              </div>
              <div>
                <dt>Write-ahead log</dt>
                <dd>{storage.walBytes?.toLocaleString('en-US') ?? 'Unknown'} bytes</dd>
              </div>
            </dl>
            <p>
              The evidence cap counts UTF-8 content and request metadata, including headers. Disk usage can be higher.
            </p>
            <p>
              Deleting events may not shrink the database. Copies can remain in the database, its write-ahead log or
              backups.
            </p>
          </section>
          <section>
            <h2>Purge history</h2>
            <p>Last cleanup check: {storage.checked ? formatTime(storage.checked) : 'Unavailable'}</p>
            {storage.history.length ? (
              <ol>
                {storage.history.map((item) => (
                  <li key={item.id}>
                    {formatTime(item.timestamp)} · {item.reason} · {eventCount(item.removed)}
                    {item.removedRuns !== null && ` · ${item.removedRuns} evaluation runs`}
                  </li>
                ))}
              </ol>
            ) : (
              <p>No recorded purges.</p>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

function ReviewDialog({ change, close }: { change: Change; close: (message: string) => void }) {
  const router = useRouter()
  const dialog = useRef<HTMLDialogElement>(null)
  const outcome = useRef('')
  const preview = useQuery({
    queryKey: ['retention-preview', change],
    queryFn: ({ signal }) => updateRetention({ data: { change }, signal }),
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })
  const reviewed = typeof preview.data === 'object' ? preview.data : undefined
  const [typed, setTyped] = useState('')
  const { mutateAsync, isPending: pending } = useMutation({
    gcTime: 0,
    mutationFn: (expected: Review) => updateRetention({ data: { change, expected } }),
    onSettled: async (result, _, __, ___, { client }) => {
      if (result === 'unauthorized') return
      router.clearCache()
      await refreshOperator(client, 'retention')
    },
  })
  const needsCount = reviewed && reviewed.removed > 100
  const limits = change.kind === 'limits'
  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  async function confirm() {
    if (!reviewed || pending || (needsCount && typed !== String(reviewed.removed))) return
    try {
      const result = await mutateAsync(reviewed)
      if (result === 'unauthorized') {
        await router.navigate({ to: '/login', search: { next: '/retention' }, replace: true })
        return
      }
      outcome.current =
        result === 'changed'
          ? 'Events or limits changed. Review the updated count and confirm again.'
          : `${limits ? 'Limits saved. ' : ''}Deleted ${eventCount(result.removed)} and ${result.removedRuns} evaluation runs.`
    } catch {
      outcome.current = 'Could not verify the change. Reload to check the current limits and count.'
    }
    dialog.current?.close()
  }

  return (
    <ConfirmDialog
      ref={dialog}
      aria-labelledby="delete-title"
      aria-describedby="delete-description"
      onClose={async (event) => {
        const element = event.currentTarget
        await Promise.allSettled(element.getAnimations().map((animation) => animation.finished))
        if (element.isConnected && !element.open) close(outcome.current)
      }}
      onCancel={(event) => {
        if (pending) event.preventDefault()
      }}
    >
      <h2 id="delete-title">
        {change.kind === 'limits'
          ? 'Apply retention limits?'
          : change.kind === 'before'
            ? `Delete before ${change.date} UTC?`
            : 'Delete everything?'}
      </h2>
      {change.kind === 'limits' && (
        <p>
          {change.limits.days} days · {eventCount(change.limits.maxEvents)} · {change.limits.maxMiB} MiB
        </p>
      )}
      <p id="delete-description">
        {preview.isError
          ? 'Could not preview this change. Check the values and retry.'
          : typeof preview.data === 'string'
            ? 'Reload the page and sign in again.'
            : reviewed
              ? `This removes ${eventCount(reviewed.removed)}, their evidence and ${reviewed.removedRuns} evaluation runs for every account. You cannot undo deletion. Capture continues.`
              : 'Checking affected events…'}
      </p>
      {preview.isError && (
        <button type="button" className="button button-secondary" onClick={() => void preview.refetch()}>
          Retry preview
        </button>
      )}
      {needsCount && (
        <label>
          Type {reviewed.removed} to confirm
          <input
            inputMode="numeric"
            autoComplete="off"
            disabled={pending}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </label>
      )}
      <div className="dialog-actions">
        <button
          type="button"
          className="button button-secondary"
          disabled={pending}
          onClick={() => dialog.current?.close()}
        >
          Cancel
        </button>
        <button
          type="button"
          className="button button-danger"
          disabled={
            !reviewed ||
            pending ||
            (!limits && !reviewed.removed && !reviewed.removedRuns) ||
            (needsCount && typed !== String(reviewed.removed))
          }
          onClick={confirm}
        >
          {pending ? 'Applying…' : limits ? 'Apply limits' : 'Confirm deletion'}
        </button>
      </div>
    </ConfirmDialog>
  )
}
