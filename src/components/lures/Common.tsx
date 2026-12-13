import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { Check, X } from 'lucide-react'
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react'
import { family, freePath, type Lure } from '../../lib/lure-config'
import { registryQuery } from '../../lib/registry-query'
import type { getRegistry } from '../../server/lure-actions'
import type { Activity } from '../../server/lure-activity'
import { afterExit } from '../afterExit'
import { ListError } from '../ListError'
import { Switch } from '../Switch'
import { Tooltip } from '../Tooltip'
import { stamp, unpublishedHint } from './format'
import { useRegistryMutation } from './useRegistryMutation'
import '../../lures.css'

export type Registry = Awaited<ReturnType<typeof getRegistry>>
export const secondary = 'button button-secondary'
export const primary = 'button lu-primary'
export function RegistryPage({ children }: { children: (data: Registry) => ReactNode }) {
  const query = useQuery({
    ...registryQuery,
    retryOnMount: false,
    refetchInterval: 5000,
  })
  return (
    <div className="lu">
      {query.isError && !query.data?.lures.length ? (
        <ListError things="lures" error={query.error} retry={() => void query.refetch()} />
      ) : !query.data ? (
        <div role="status">
          {[1, 2, 3].map((n) => (
            <div key={n} className="lu-skeleton" />
          ))}
          Loading lures…
        </div>
      ) : (
        <>
          {!query.data.live && (
            <div className="lu-alert" role="alert">
              <strong>Decoy not listening.</strong> Lures are saved. Changes apply when the decoy comes back.
            </div>
          )}
          {query.isError && <ListError compact things="lures" error={query.error} retry={() => void query.refetch()} />}
          {children(query.data)}
        </>
      )}
    </div>
  )
}
export function Tag({ children, dashed = false }: { children: ReactNode; dashed?: boolean }) {
  return (
    <span className="lu-tag" data-dashed={dashed}>
      {children}
    </span>
  )
}
export function Copy({ text, label = '', iconOnly }: { text: string; label?: string; iconOnly?: boolean }) {
  const [state, set] = useState('')
  const Feedback = state === 'Copy failed' ? X : Check
  return (
    <button
      className="lu-copy"
      type="button"
      aria-label={`Copy ${label || 'endpoint'}`}
      title={iconOnly ? `Copy ${text}` : undefined}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          set('Copied')
        } catch {
          set('Copy failed')
        }
        setTimeout(() => set(''), 1800)
      }}
    >
      <span className="lu-sr" role="status">
        {state}
      </span>
      {state && !iconOnly ? (
        state
      ) : (
        <>
          <span className="lu-copy-icons" data-feedback={!!state}>
            <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor">
              <path d="M5 10H2V2h8v3" />
              <rect x="5" y="5" width="9" height="9" />
            </svg>
            {iconOnly && <Feedback size={14} aria-hidden="true" />}
          </span>
          {!iconOnly && label}
        </>
      )}
    </button>
  )
}
export function Modal({
  title,
  children,
  close,
  alert = false,
}: {
  title: string
  children: ReactNode | ((dismiss: () => void) => ReactNode)
  close: () => void
  alert?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    const el = ref.current
    el?.showModal()
    return () => el?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="lu-modal"
      role={alert ? 'alertdialog' : undefined}
      aria-labelledby={id}
      onClose={(event) => {
        if (!event.currentTarget.open) afterExit(event.currentTarget, close)
      }}
    >
      <h2 id={id}>{title}</h2>
      {typeof children === 'function' ? children(() => ref.current?.close()) : children}
    </dialog>
  )
}
export function Options({
  label,
  items,
  index,
  select,
}: {
  label: string
  items: ReactNode[]
  index: number
  select: (n: number) => void
}) {
  return (
    <div role="listbox" aria-label={label} className="lu-options">
      {items.map((item, i) => (
        <button
          type="button"
          role="option"
          // biome-ignore lint/suspicious/noArrayIndexKey: focus follows the listbox position while labels are edited
          key={i}
          tabIndex={i === index ? 0 : -1}
          aria-selected={i === index}
          onClick={() => select(i)}
          onKeyDown={(e) => {
            const next = (
              {
                ArrowUp: Math.max(i - 1, 0),
                ArrowDown: Math.min(i + 1, items.length - 1),
                Home: 0,
                End: items.length - 1,
              } as Record<string, number>
            )[e.key]
            if (next === undefined) return
            e.preventDefault()
            select(next)
            ;(e.currentTarget.parentElement?.children[next] as HTMLElement)?.focus()
          }}
        >
          {item}
        </button>
      ))}
    </div>
  )
}
export function Tabs({
  label,
  panel,
  items,
  active,
  change,
}: {
  label: string
  panel: string
  items: string[]
  active: string
  change: (s: string) => void
}) {
  const previous = useRef<HTMLButtonElement>(null)
  function slideUnderline(to: HTMLButtonElement | null) {
    if (!to || previous.current === to) return
    const from = previous.current
    previous.current = to
    if (!from?.isConnected || !to.offsetWidth) return
    to.style.setProperty('--tab-offset', `${from.offsetLeft - to.offsetLeft}px`)
    to.style.setProperty('--tab-scale', String(from.offsetWidth / to.offsetWidth))
  }
  return (
    <div role="tablist" aria-label={label} className="lu-tabs">
      {items.map((s, i) => (
        <button
          type="button"
          role="tab"
          ref={s === active ? slideUnderline : undefined}
          aria-controls={s === active ? panel : undefined}
          key={s}
          tabIndex={s === active ? 0 : -1}
          aria-selected={s === active}
          onClick={() => change(s)}
          onKeyDown={(e) => {
            const n = items.length
            const next = (
              { ArrowLeft: (i + n - 1) % n, ArrowRight: (i + 1) % n, Home: 0, End: n - 1 } as Record<string, number>
            )[e.key]
            if (next === undefined) return
            e.preventDefault()
            change(items[next])
            ;(e.currentTarget.parentElement?.children[next] as HTMLElement)?.focus()
          }}
        >
          {s}
        </button>
      ))}
    </div>
  )
}
export function Spark({ a, big = false }: { a: Activity; big?: boolean }) {
  const max = Math.max(1, ...a.buckets)
  const time = (i: number) => new Date(a.start + i * 21600000)
  return (
    <>
      <div
        className="lu-spark"
        data-big={big}
        role="img"
        aria-label={`${a.requests} requests in 7 days, peak ${Math.max(...a.buckets)} per 6 hours`}
      >
        {a.buckets.map((n, i) => (
          <span
            key={time(i).toISOString()}
            title={`${n} requests · ${stamp(time(i).toISOString())} – ${stamp(time(i + 1).toISOString())}`}
          >
            <i style={{ height: `${(100 * n) / max}%` }} />
          </span>
        ))}
      </div>
      {big && (
        <div className="lu-days">
          {[0, 4, 8, 12, 16, 20, 24].map((i) => (
            <span key={i}>
              {time(i).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' })}
            </span>
          ))}
        </div>
      )}
    </>
  )
}
export function EventsLink({ l, children, button = false }: { l: Lure; children: ReactNode; button?: boolean }) {
  return (
    <Link
      className={button ? secondary : ''}
      to="/events"
      search={{ lure: family(l.kind), lureId: l.id, window: '7d' }}
    >
      {children}
    </Link>
  )
}
export function Toggle(props: { l: Lure; data: Registry }) {
  const mutation = useRegistryMutation()
  return <RegistryToggle {...props} mutation={mutation} />
}
export function RegistryToggle({
  l,
  data,
  updated,
  mutation: m,
}: {
  l: Lure
  data: Registry
  updated?: (l: Lure) => void
  mutation: ReturnType<typeof useRegistryMutation>
}) {
  const status = m.isPending
    ? 'Applying…'
    : !l.enabled
      ? 'Off'
      : !data.base[l.kind]
        ? 'Unpublished'
        : data.live
          ? 'Serving'
          : 'Not served'
  return (
    <div className="lu-flex lu-state">
      <Switch
        label={`Enable ${l.name}`}
        on={l.enabled}
        disabled={m.isPending}
        change={(enabled) =>
          m.mutate(
            { action: 'save', draft: { ...l, enabled } },
            {
              onSuccess: (r) => {
                if (r.saved) updated?.(r.saved)
              },
            },
          )
        }
      />
      {updated && <span className="lu-wide">Enabled</span>}
      <span role="status" data-state={status}>
        {status === 'Unpublished' ? (
          <Tooltip label={unpublishedHint(l.kind)}>
            <button type="button" className="unpublished">
              {status}
            </button>
          </Tooltip>
        ) : (
          status
        )}
      </span>
      {m.error && <small role="alert">{m.error.message}</small>}
    </div>
  )
}
function download(l: Lure) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(l, null, 2)], { type: 'application/json' }))
  a.download = `lure-${l.id}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
export function Actions({ l, data }: { l: Lure; data: Registry }) {
  const [deleting, set] = useState(false)
  const [name, confirm] = useState('')
  const navigate = useNavigate()
  const m = useRegistryMutation()
  const a = data.stats[l.id]
  const menu = useRef<HTMLDetailsElement>(null)
  function duplicate() {
    const draft = { ...l, id: '', version: 0, enabled: false, name: `${l.name.slice(0, 73)} (copy)` }
    draft.path = freePath(draft, data.lures)
    m.mutate(
      { action: 'save', draft },
      {
        onSuccess: (r) => {
          if (r.saved) void navigate({ to: '/lures/$id', params: { id: r.saved.id } })
        },
      },
    )
  }
  return (
    <>
      <details
        ref={menu}
        className="lu-menu"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.currentTarget.open = false
            e.currentTarget.querySelector('summary')?.focus()
          }
        }}
      >
        <summary aria-label={`Actions for ${l.name}`}>⋯</summary>
        <div>
          <button type="button" disabled={m.isPending} onClick={duplicate}>
            Duplicate
          </button>
          <button type="button" onClick={() => download(l)}>
            Export config
          </button>
          <button
            type="button"
            className="lu-red"
            onClick={() => {
              confirm('')
              set(true)
              menu.current?.removeAttribute('open')
              menu.current?.querySelector('summary')?.focus()
            }}
          >
            Delete
          </button>
        </div>
      </details>
      {m.error && !deleting && <small role="alert">{m.error.message}</small>}
      {deleting && (
        <Modal alert title={`Delete ${l.name}?`} close={() => set(false)}>
          <ul>
            <li>POST {l.path} stops answering now. Visitors get a 404, logged as an unrouted request.</li>
            <li>
              Retention still applies to the saved history ({a.events} {a.events === 1 ? 'event' : 'events'},{' '}
              {a.retained} {a.retained === 1 ? 'session' : 'sessions'}). It will show this lure as deleted.
            </li>
            <li>Settings and tools are gone. Export first if you may want them back.</li>
          </ul>
          <label>
            Type <strong>{l.name}</strong> to confirm
            <input value={name} onChange={(e) => confirm(e.target.value)} />
          </label>
          {m.error && <p role="alert">{m.error.message}</p>}
          <footer className="lu-flex">
            <button type="button" onClick={() => download(l)}>
              Export config
            </button>
            <span className="lu-grow" />
            <button
              type="button"
              className={secondary}
              onClick={(event) => event.currentTarget.closest('dialog')?.close()}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={name !== l.name || m.isPending}
              className="button lu-delete"
              onClick={() => m.mutate({ action: 'delete', name, id: l.id, version: l.version })}
            >
              Delete lure
            </button>
          </footer>
        </Modal>
      )}
    </>
  )
}
