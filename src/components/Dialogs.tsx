import { type ComponentProps, useRef } from 'react'
import { Checkbox } from './Checkbox'
import { Select } from './Select'

export function ConfirmDialog(props: ComponentProps<'dialog'>) {
  return <dialog className="confirm-dialog" {...props} />
}

export function ExportDialog({
  count,
  params,
  allEvents = false,
}: {
  count: number
  params: Record<string, string | number | object | undefined>
  allEvents?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const session = !!params.conversation
  return (
    <>
      <button
        className="button button-secondary"
        type="button"
        disabled={!count}
        onClick={() => {
          dialog.current?.querySelector('form')?.reset()
          dialog.current?.showModal()
        }}
      >
        {allEvents ? 'Export all events…' : session ? 'Export…' : `Export ${count}…`}
      </button>
      <ConfirmDialog ref={dialog} aria-labelledby="export-heading">
        <form action="/api/export" method="get" onSubmit={() => dialog.current?.close()}>
          <h2 id="export-heading">
            {allEvents
              ? 'Export all events'
              : session
                ? 'Export conversation'
                : `Export ${count} ${count === 1 ? 'request' : 'requests'}`}
          </h2>
          <p>Exports include visitor-supplied text and may contain secrets that redaction missed.</p>
          {Object.entries(params).map(
            ([key, value]) =>
              value !== undefined && (
                <input
                  key={key}
                  type="hidden"
                  name={key}
                  value={typeof value === 'object' ? JSON.stringify(value) : value}
                />
              ),
          )}
          <label>
            Format
            <Select name="format">
              <option value="json">JSON</option>
              <option value="jsonl">JSONL</option>
            </Select>
          </label>
          {!session && (
            <label className="raw-toggle">
              <Checkbox name="raw" value="1" />
              Include raw events and captured content
            </label>
          )}
          <div className="dialog-actions">
            <button type="button" className="button button-secondary" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button className="button download" type="submit">
              Download
            </button>
          </div>
        </form>
      </ConfirmDialog>
    </>
  )
}
