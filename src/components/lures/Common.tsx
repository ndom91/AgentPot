import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { Check, X } from 'lucide-react'
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react'
import { decoyDetails } from '../../lib/decoys'
import { family, freePath, type Lure } from '../../lib/lure-config'
import { registryConfigQuery, registryQuery } from '../../lib/registry-query'
import type { getRegistry } from '../../server/lure-actions'
import type { Activity } from '../../server/lure-activity'
import { afterExit } from '../afterExit'
import { ListError } from '../ListError'
import { Switch } from '../Switch'
import { Tooltip } from '../Tooltip'
import { stamp, unpublishedHint } from './format'
import { useRegistryMutation } from './useRegistryMutation'
import '../../lures.css'

function registryView(data: Awaited<ReturnType<typeof getRegistry>>) {
  return { ...data, decoyDetails: decoyDetails(data.decoys) }
}
export type Registry = ReturnType<typeof registryView>
export const secondary = 'button button-secondary'
export const primary = 'button lu-primary'
export function RegistryPage({
  children,
  things = 'lures',
  activity = true,
}: {
  children: (data: Registry) => ReactNode
  things?: string
  activity?: boolean
}) {
  const query = useQuery({
    ...(activity ? registryQuery : registryConfigQuery),
    select: registryView,
    retryOnMount: false,
    refetchInterval: 5000,
  })
  return (
    <div className="lu">
      {query.isError && !query.data ? (
        <ListError things={things} error={query.error} retry={() => void query.refetch()} />
      ) : !query.data ? (
        <div role="status">
          {[1, 2, 3].map((n) => (
            <div key={n} className="lu-skeleton" />
          ))}
          Loading {things}…
        </div>
      ) : (
        <>
          {!query.data.live && (
            <div className="lu-alert" role="alert">
              <strong>Decoy not listening.</strong> Lures are saved. Changes apply when the decoy comes back.
            </div>
          )}
          {query.isError && (
            <ListError compact things={things} error={query.error} retry={() => void query.refetch()} />
          )}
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
  const { copy, message: state } = useClipboard()
  const Feedback = state === 'Copy failed' ? X : Check
  return (
    <button
      className="lu-copy"
      type="button"
      aria-label={`Copy ${label || 'endpoint'}`}
      title={iconOnly ? `Copy ${text}` : undefined}
      onClick={() => void copy(text)}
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
export function DiscardChanges({ stay, discard }: { stay: () => void; discard: () => void }) {
  return (
    <Modal alert title="Leave without saving?" close={stay}>
      {(dismiss) => (
        <footer className="lu-flex">
          <button type="button" className={secondary} onClick={dismiss}>
            Stay
          </button>
          <button type="button" className="button lu-delete" onClick={discard}>
            Discard and leave
          </button>
        </footer>
      )}
    </Modal>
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
    <BaseTabs.Root
      className="contents"
      orientation="vertical"
      value={index}
      onValueChange={(value) => select(Number(value))}
    >
      <BaseTabs.List activateOnFocus loopFocus={false} aria-label={label} className="lu-options">
        {items.map((item, i) => (
          <BaseTabs.Tab
            value={i}
            // biome-ignore lint/suspicious/noArrayIndexKey: focus follows the listbox position while labels are edited
            key={i}
          >
            {item}
          </BaseTabs.Tab>
        ))}
      </BaseTabs.List>
    </BaseTabs.Root>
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
  return (
    <BaseTabs.Root className="contents" value={active} onValueChange={(value) => change(String(value))}>
      <BaseTabs.List activateOnFocus aria-label={label} className="lu-tabs">
        {items.map((s) => (
          <BaseTabs.Tab value={s} aria-controls={s === active ? panel : undefined} key={s}>
            {s}
          </BaseTabs.Tab>
        ))}
        <BaseTabs.Indicator className="lu-tab-indicator" />
      </BaseTabs.List>
    </BaseTabs.Root>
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
  downloadBlob(new Blob([JSON.stringify(l, null, 2)], { type: 'application/json' }), `lure-${l.id}`, 'json')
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
          {(l.kind === 'http' || l.kind === 'mcp') && (
            <button
              type="button"
              onClick={() => {
                if (menu.current) menu.current.open = false
                void navigate({ to: '/lures/$id', params: { id: l.id }, hash: 'lure-decoys' })
              }}
            >
              Configure decoys
            </button>
          )}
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

import { Tabs as BaseTabs } from '@base-ui/react/tabs'
import { downloadBlob } from '../../lib/download'
import { useClipboard } from '../useClipboard'
