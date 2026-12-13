import { createContext, type ReactNode, useContext, useId } from 'react'
import { type Draft, freePath, kinds } from '../../lib/lure-config'
import type { Registry } from './Common'

export type Edit = {
  draft: Draft
  set: (d: Draft) => void
  errors: Record<string, string>
  changes: Record<string, string>
  data: Registry
}
export const FormContext = createContext<Edit | null>(null)
export function useForm() {
  const form = useContext(FormContext)
  if (!form) throw new Error('Missing lure form')
  return form
}
export function Mark({ field }: { field: string }) {
  const { changes } = useForm()
  return changes[field] ? <small className="lu-mark">▪ {changes[field]}</small> : null
}
export function Field({
  field,
  label,
  value,
  change,
  hint,
  rows,
  prefix,
  mono = false,
  hidden = false,
}: {
  field: string
  label: string
  value: string | number
  change?: (s: string) => void
  hint?: ReactNode
  rows?: number
  prefix?: string
  mono?: boolean
  hidden?: boolean
}) {
  const { errors } = useForm()
  const error = errors[field]
  const id = useId()
  const attrs = {
    id,
    value,
    readOnly: !change,
    'aria-invalid': !!error,
    'aria-describedby': hint || error ? `${id}-hint` : undefined,
    'data-field': field,
    onChange: (e: { target: { value: string } }) => change?.(e.target.value),
  }
  return (
    <div className="lu-field" data-mono={mono}>
      <label className={hidden ? 'lu-sr' : ''} htmlFor={id}>
        {label} <Mark field={field} />
      </label>
      {rows ? (
        <textarea {...attrs} rows={rows} />
      ) : (
        <div className="lu-input">
          {prefix && <code>{prefix}</code>}
          <input type={typeof value === 'number' ? 'number' : 'text'} {...attrs} />
        </div>
      )}
      {(error || hint) && (
        <small id={`${id}-hint`} className={error ? 'lu-warn' : ''}>
          {error}
          {!error || field === 'path' ? hint : null}
        </small>
      )}
    </div>
  )
}
export function PathField() {
  const { draft: d, set, errors, data } = useForm()
  const suggestion = errors.path?.includes('already owns') ? freePath(d, data.lures) : null
  return (
    <Field
      field="path"
      label="Endpoint path"
      prefix={data.base[d.kind] ?? undefined}
      value={d.path}
      change={(path) => set({ ...d, path })}
      mono
      hint={
        suggestion ? (
          <>
            {' '}
            Try{' '}
            <button type="button" className="lu-link" onClick={() => set({ ...d, path: suggestion })}>
              {suggestion}
            </button>
            .
          </>
        ) : !errors.path && !data.base[d.kind] ? (
          `To publish this lure, set AGENTPOT_${d.kind.toUpperCase()}_HOST, route that hostname to the decoy and restart AgentPot.`
        ) : !errors.path ? (
          'Answers POST at this path. Must not overlap another lure.'
        ) : null
      }
    />
  )
}
export function Protocol() {
  return <Field field="kind" label="Protocol" value={kinds[useForm().draft.kind]} hint="Fixed after creation" />
}
export function firstError() {
  const el = document.querySelector<HTMLElement>('.lu [aria-invalid=true]')
  el?.closest('details')?.setAttribute('open', '')
  el?.focus()
}
export function Section({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="lu-section">
      <h2>{title}</h2>
      {note && <p>{note}</p>}
      {children}
    </section>
  )
}
