import { createFileRoute, redirect, useRouter } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { AppLayout } from '../components/AppLayout'
import type { DeletionSnapshot } from '../server/events.mjs'
import { deleteEverything, getRetention } from '../server/retention'

export const Route = createFileRoute('/retention')({
  head: () => ({ meta: [{ title: 'Retention · AgentPot' }] }),
  gcTime: 0,
  loader: {
    staleReloadMode: 'blocking',
    handler: async () => {
      const result = await getRetention()
      if (result.signedIn) return result
      if (!result.hasOperator) throw redirect({ to: '/setup' })
      throw redirect({ to: '/login', search: { next: '/retention' } })
    },
  },
  component: Retention,
})

function eventCount(count: number) {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'event' : 'events'}`
}

function Retention() {
  const { username, policy, snapshot } = Route.useLoaderData()
  return (
    <AppLayout username={username} policy={policy} eventCount={snapshot.count}>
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
              <div className="retention-limits">
                <label>
                  Retention window
                  <span>
                    <input readOnly value={policy.days} /> days
                  </span>
                </label>
                <label>
                  Event cap
                  <span>
                    <input readOnly value={policy.maxEvents.toLocaleString('en-US')} /> events
                  </span>
                </label>
              </div>
              <p>
                AgentPot removes the oldest events when either limit is reached. Cleanup runs at startup, hourly and on
                each new event.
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
            <DeleteNow snapshot={snapshot} />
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
                  Lure, operation, request ID and conversation or completion ID when available. Requests and
                  interactions count separately.
                </dd>
                {policy.content && (
                  <>
                    <dt>Captured content</dt>
                    <dd>Visitor messages, selected model prompts, MCP tool arguments and synthetic responses.</dd>
                  </>
                )}
                <dt>Discarded</dt>
                <dd>HTTP headers, query strings and unrecognized paths.</dd>
              </dl>
            </section>
            <section>
              <h2>Storage</h2>
              <p>Events are stored locally in SQLite. The event cap limits rows, not disk space.</p>
              <p>
                Deleting events may not shrink the database. Copies can remain in the database, its write-ahead log or
                backups.
              </p>
            </section>
          </div>
        </div>
      </div>
    </AppLayout>
  )
}

function DeleteNow({ snapshot }: { snapshot: DeletionSnapshot }) {
  const router = useRouter()
  const dialog = useRef<HTMLDialogElement>(null)
  const [reviewed, setReviewed] = useState(snapshot)
  const [typed, setTyped] = useState('')
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState('')
  const needsCount = reviewed.count > 100

  function open() {
    setReviewed(snapshot)
    setTyped('')
    setNotice('')
    dialog.current?.showModal()
  }

  async function confirm() {
    if (pending || (needsCount && typed !== String(reviewed.count))) return
    setPending(true)
    try {
      const result = await deleteEverything({ data: reviewed })
      if (result === 'unauthorized') {
        await router.navigate({ to: '/login', search: { next: '/retention' }, replace: true })
        return
      }
      router.clearCache()
      await router.invalidate()
      setNotice(
        result === 'deleted'
          ? `Deleted ${eventCount(reviewed.count)}.`
          : 'Events changed. Nothing was deleted by this request. Review the current count before confirming again.',
      )
    } catch {
      setNotice('Could not verify deletion. Reload the page to check the current count.')
    } finally {
      dialog.current?.close()
      setPending(false)
    }
  }

  return (
    <section>
      <h2>Delete now</h2>
      <p>{snapshot.count ? `${eventCount(snapshot.count)} stored across all lures.` : 'No events to delete.'}</p>
      <button type="button" className="button button-danger" disabled={!snapshot.count || pending} onClick={open}>
        Delete everything…
      </button>
      <div role="status">{notice && <p>{notice}</p>}</div>
      <dialog
        className="confirm-dialog"
        ref={dialog}
        aria-labelledby="delete-title"
        aria-describedby="delete-description"
        onCancel={(event) => {
          if (pending) event.preventDefault()
        }}
      >
        <h2 id="delete-title">Delete {eventCount(reviewed.count)}?</h2>
        <p id="delete-description">
          This removes all retained events and their evidence for every account. You cannot undo this. New events will
          still be recorded.
        </p>
        {needsCount && (
          <label>
            Type {reviewed.count} to confirm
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
            disabled={pending || (needsCount && typed !== String(reviewed.count))}
            onClick={confirm}
          >
            {pending ? 'Deleting…' : 'Delete everything'}
          </button>
        </div>
      </dialog>
    </section>
  )
}
