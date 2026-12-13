import { useLayoutEffect, useRef, useState } from 'react'
import type { Preview } from '../../server/retention-report'
import { ConfirmDialog } from '../Dialogs'
import { byLure } from './Limits'
import { clock, count, date, ExportSelection, type Report, useAction, usePreview } from './shared'

type Manual = { everything: true } | { before: string }
const sessionCount = (p: Preview) => count(p.sessions.partial.length + p.sessions.removed.length, 'session')
const summary = (events: number, sessions: string, runs: number) =>
  `${count(events)}, ${sessions} and ${count(runs, 'experiment run')}`

function Confirmation({ selection, close }: { selection: Manual; close: (message?: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const [typed, type] = useState('')
  const preview = usePreview(selection, true, 'confirm')
  const action = useAction('/delete')
  const p = preview.data
  const all = 'everything' in selection
  const pending = action.isPending
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    cancel.current?.focus()
    return () => dialog?.close()
  }, [])
  return (
    <ConfirmDialog
      ref={ref}
      className="confirm-dialog rt-dialog"
      role="alertdialog"
      aria-labelledby="rt-title"
      aria-describedby="rt-description"
      onCancel={(event) => {
        event.preventDefault()
        if (!pending) close()
      }}
    >
      <h2 id="rt-title">
        {all
          ? 'Delete all captured evidence?'
          : p
            ? `Delete ${count(p.deletes)} from before ${date(selection.before, true)}?`
            : 'Checking affected events…'}
      </h2>
      <div id="rt-description">
        {preview.error ? (
          <p role="alert">
            {preview.error.message}{' '}
            <button type="button" onClick={() => void preview.refetch()}>
              Try again
            </button>
          </p>
        ) : p ? (
          <ul>
            {all ? (
              <>
                <li>
                  {count(p.deletes)}, {sessionCount(p)}, {count(p.visitorInputs, 'visitor input')} and{' '}
                  {count(p.runs, 'experiment run')}.
                </li>
                <li>Lures, personas, users and settings stay. Capture continues right away.</li>
              </>
            ) : (
              <>
                <li>
                  Everything before <code>{selection.before} 00:00 UTC</code>: {count(p.deletes)}
                  {p.deletes ? ` (${byLure(p)})` : ''}, in {sessionCount(p)}.
                </li>
                <li>
                  {p.visitorInputs
                    ? `${count(p.visitorInputs, 'visitor input')} affected.`
                    : 'No visitor inputs are affected.'}
                </li>
                {!!p.runs && <li>{count(p.runs, 'experiment run')} will also be deleted.</li>}
              </>
            )}
            <li>This can't be undone. Files shrink after the next compaction.</li>
          </ul>
        ) : null}
      </div>
      {all && (
        <label>
          <span>
            Type <code>delete everything</code> to confirm
          </span>
          <input value={typed} onChange={(event) => type(event.target.value)} autoComplete="off" disabled={pending} />
        </label>
      )}
      {action.error && <p role="alert">{action.error.message}</p>}
      <footer>
        {p && <ExportSelection dialog selection={selection} preview={p} />}
        <button
          type="button"
          ref={cancel}
          className="button button-secondary"
          disabled={pending}
          onClick={() => close()}
        >
          Cancel
        </button>
        <button
          type="button"
          className="button rt-danger"
          disabled={
            !p ||
            preview.isFetching ||
            preview.isError ||
            pending ||
            (!p.deletes && (!all || !p.runs)) ||
            (all && typed !== 'delete everything')
          }
          onClick={() =>
            p &&
            action.mutate(
              { ...selection, token: p.token, confirm: all ? typed : true },
              {
                onSuccess: (result) =>
                  close(`Deleted ${count(result.removed)} and ${count(result.removedRuns, 'experiment run')}.`),
                onError: () => type(''),
              },
            )
          }
        >
          {pending ? 'Deleting…' : all ? 'Delete everything' : p ? `Delete ${count(p.deletes)}` : 'Delete'}
        </button>
      </footer>
    </ConfirmDialog>
  )
}

export function DeleteNow({ data, version, disabled }: { data: Report; version: string; disabled: boolean }) {
  const [before, setDate] = useState(() => new Date(data.now).toISOString().slice(0, 10))
  const [selection, open] = useState<Manual>()
  const [notice, setNotice] = useState('')
  const query = usePreview({ before }, !!before, version)
  const p = before ? query.data : undefined
  const { events, sessions, runs } = data.usage
  return (
    <section>
      <h2>Delete now</h2>
      <div className="rt-deletes">
        <div>
          <div>
            <label htmlFor="rt-date">Delete events before a date</label>
            <p>
              Everything before 00:00 UTC on that day.{' '}
              {p && (
                <>
                  For {date(before)}:{' '}
                  <code>
                    {count(p.deletes)} · {sessionCount(p)}
                  </code>
                  .
                </>
              )}
            </p>
            {query.error && (
              <p role="alert">
                {query.error.message}{' '}
                <button type="button" onClick={() => void query.refetch()}>
                  Try again
                </button>
              </p>
            )}
          </div>
          <div className="rt-flex">
            <div className="rt-date">
              <input type="date" id="rt-date" value={before} onChange={(event) => setDate(event.target.value)} />
              {before && <code aria-hidden="true">{before}</code>}
            </div>
            <button
              type="button"
              disabled={disabled || !p?.deletes || query.isError}
              className="button button-danger"
              onClick={() => open({ before })}
            >
              Delete {p ? count(p.deletes) : 'events'}…
            </button>
          </div>
        </div>
        <div>
          <div>
            <strong>Delete everything</strong>
            <p>{summary(events, count(sessions, 'session'), runs)}. Lures, personas and settings stay.</p>
          </div>
          <button
            type="button"
            disabled={disabled || (!events && !runs)}
            className="button button-danger"
            onClick={() => open({ everything: true })}
          >
            Delete everything…
          </button>
        </div>
      </div>
      <p className="rt-foot">
        Deletion can't be undone. Files on disk shrink only after compaction, and copies can remain in backups.
      </p>
      {notice && <div role="status">{notice}</div>}
      {selection && (
        <Confirmation
          selection={selection}
          close={(message) => {
            open(undefined)
            setNotice(message ?? '')
          }}
        />
      )}
    </section>
  )
}

export function Saved({ at, removed, stripped }: { at: string; removed: number; stripped: number }) {
  return (
    <div className="rt-save" role="status">
      <strong>
        Saved. Cleanup ran at {clock(at)} UTC and removed {count(removed)}.
        {stripped ? ` Stripped content from ${count(stripped)}.` : ''}
      </strong>
      <button type="button" onClick={() => document.getElementById('rt-history')?.focus()}>
        View in purge history
      </button>
    </div>
  )
}
