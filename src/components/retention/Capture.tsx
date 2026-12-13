import { Check } from 'lucide-react'
import { limits } from '../../lib/lures'
import type { CaptureMode } from '../../lib/retention'
import { Checkbox } from '../Checkbox'
import { LazyDetails } from '../LazyDetails'
import { Bytes, count, num, type Report } from './shared'

const modes = [
  {
    id: 'content',
    name: 'Metadata and content',
    hint: 'Adds messages, prompts and tool arguments.',
  },
  {
    id: 'metadata',
    name: 'Metadata only',
    hint: 'No message bodies, prompts or arguments.',
  },
] as const

function Stored({ yes }: { yes: boolean }) {
  return (
    <td>
      <span className="sr-only">{yes ? 'Stored' : 'Not stored'}</span>
      {yes ? <Check size={12} aria-hidden="true" /> : <span aria-hidden="true">—</span>}
    </td>
  )
}

export function Capture({
  data,
  mode,
  strip,
  set,
  stripped,
}: {
  data: Report
  mode: CaptureMode
  strip: boolean
  set: (mode: CaptureMode, strip: boolean) => void
  stripped?: number
}) {
  return (
    <section>
      <h2>Capture</h2>
      <p>Applies to new events only.</p>
      <fieldset className="rt-modes">
        <legend className="sr-only">Capture mode</legend>
        {modes.map((m) => (
          <label key={m.id}>
            <input type="radio" name="capture" value={m.id} checked={mode === m.id} onChange={() => set(m.id, false)} />
            <span>
              <strong>{m.name}</strong>
              {mode === m.id && mode !== data.captureMode && <small> edited</small>}
              <span>{m.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {mode === 'metadata' && (
        <div className="rt-strip-option">
          New events won’t store message bodies, prompts or tool arguments. Content already stored stays until the
          limits remove it.
          <label>
            <Checkbox checked={strip} onChange={(event) => set(mode, event.target.checked)} />
            Also delete stored content now
          </label>
          <p>
            {strip && stripped !== undefined
              ? `Removes captured content from ${count(stripped)}. `
              : 'Removes stored content and derived mentions. '}
            Event metadata stays.
          </p>
        </div>
      )}
      <div role="note" className="rt-note">
        <strong className="rt-dot">Free text isn't scanned for credentials or personal information.</strong>
        <p>
          A visitor can paste either into a message, and it's stored as sent. Only the JSON fields below are redacted.
        </p>
      </div>
      <div className="rt-between">
        <h3>Redacted JSON fields</h3>
        <small>built in</small>
      </div>
      <div className="rt-chips">
        {data.redactedFields.map((name) => (
          <code key={name}>{name}</code>
        ))}
      </div>
      <LazyDetails summary="Redaction and size limits">
        <p>
          Fields are matched by name at any depth, case ignored. Values become <code>"{data.redaction}"</code>. Matching
          ignores punctuation and includes suffixes. Content over {num(data.maxString)} characters per string or{' '}
          {num(data.maxEvidence)} per record is cut and marked as truncated. Request bodies over{' '}
          <Bytes value={limits.maxBody} /> are rejected.
        </p>
      </LazyDetails>
      <LazyDetails summary="What each mode stores">
        <table className="rt-fields" aria-label="What each mode stores">
          <thead>
            <tr>
              <th>Category</th>
              <th>Fields</th>
              <th>Metadata only</th>
              <th>With content</th>
            </tr>
          </thead>
          <tbody>
            {data.storedFields.map((group) => (
              <tr key={group.category}>
                <th scope="row">{group.category}</th>
                <td>{group.fields}</td>
                <Stored yes={group.metadata} />
                <Stored yes={group.content} />
              </tr>
            ))}
          </tbody>
        </table>
      </LazyDetails>
    </section>
  )
}
