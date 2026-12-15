import { createFileRoute, Link, useBlocker } from '@tanstack/react-router'
import { useState } from 'react'
import { DiscardChanges, Modal, primary, type Registry, RegistryPage, secondary, Tag } from '../components/lures/Common'
import { Section } from '../components/lures/Fields'
import { useRegistryMutation } from '../components/lures/useRegistryMutation'
import { PageSkeleton } from '../components/PageSkeleton'
import { Select } from '../components/Select'
import { type Decoy, decoyKinds, decoySchema, decoyTemplate, ticketNumbers } from '../lib/decoys'
import { registryConfigLoader } from '../lib/registry-query'

export const Route = createFileRoute('/_operator/decoys')({
  preloadStaleTime: 0,
  loader: registryConfigLoader,
  pendingComponent: PageSkeleton,
  head: () => ({ meta: [{ title: 'Decoys · AgentPot' }] }),
  validateSearch: (s: Record<string, unknown>): { edit?: string; kind?: Decoy['kind'] } => ({
    edit: typeof s.edit === 'string' ? s.edit : undefined,
    kind: s.kind === 'artifact' || s.kind === 'resource' || s.kind === 'canary' ? s.kind : undefined,
  }),
  component: Decoys,
})

const descriptions = {
  artifact: 'A synthetic workspace configuration with an optional manifest and report.',
  resource: 'A fictional incident report clients can list and read over MCP.',
  canary: 'An expiring link that records when a client fetches it.',
}

function usage(data: Registry, id: string) {
  return data.lures.filter(
    (lure) =>
      (lure.kind === 'http' || lure.kind === 'mcp') && (lure.config.decoyId === id || lure.config.canaryId === id),
  )
}

function Decoys() {
  const { edit, kind } = Route.useSearch()
  return (
    <RegistryPage things="decoys" activity={false}>
      {(data) => {
        const selected = data.decoys.find((item) => item.id === edit)
        const initial = selected ?? (kind ? decoyTemplate(kind) : undefined)
        return (
          <>
            <header className="toolbar">
              <h1>Decoys</h1>
              {initial && (
                <Link className={secondary} to="/decoys" search={{}}>
                  All decoys
                </Link>
              )}
            </header>
            <div className={initial ? 'lu-layout lu-decoy-layout' : undefined}>
              <div>
                <Section title="New decoy">
                  <div className="lu-cards">
                    {(Object.keys(decoyKinds) as Decoy['kind'][]).map((type) => (
                      <Link key={type} className="lu-box" to="/decoys" search={{ kind: type }}>
                        <strong>{decoyKinds[type]}</strong>
                        <small>{descriptions[type]}</small>
                      </Link>
                    ))}
                  </div>
                </Section>
                <Section title="Saved decoys">
                  {data.decoys.length === 0 && <p>Choose a decoy type to create one, then attach it in Lures.</p>}
                  <div className="lu-cards">
                    {data.decoys.map((item) => (
                      <Link key={item.id} className="lu-box" to="/decoys" search={{ edit: item.id }}>
                        <span className="lu-between">
                          <strong>{item.name}</strong> <Tag>{decoyKinds[item.kind]}</Tag>
                        </span>
                        <small>
                          {usage(data, item.id)
                            .map((lure) => lure.name)
                            .join(' · ') || 'Unattached'}
                        </small>
                      </Link>
                    ))}
                  </div>
                </Section>
              </div>
              {initial && <Editor key={initial.id || initial.kind} initial={initial} data={data} />}
              {edit && !selected && (
                <Section title="Decoy not found">
                  <Link to="/decoys" search={{}}>
                    Back to Decoys
                  </Link>
                </Section>
              )}
            </div>
          </>
        )
      }}
    </RegistryPage>
  )
}

function Editor({ initial, data }: { initial: Decoy; data: Registry }) {
  const [saved, setSaved] = useState(initial)
  const [draft, set] = useState(initial)
  const [deleting, confirm] = useState(false)
  const mutation = useRegistryMutation()
  const navigate = Route.useNavigate()
  const attached = initial.id ? usage(data, initial.id) : []
  const parsed = decoySchema.safeParse(draft)
  const stale = saved.version !== initial.version && !mutation.isPending
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      dirty &&
      current.routeId === '/_operator/decoys' &&
      (next.routeId !== '/_operator/decoys' ||
        current.search.edit !== next.search.edit ||
        current.search.kind !== next.search.kind),
    enableBeforeUnload: dirty,
    withResolver: true,
  })
  return (
    <Section
      title={initial.id ? initial.name : `New ${decoyKinds[draft.kind].toLowerCase()}`}
      note="Use fictional data. Attached lures serve these fields to visitors."
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!parsed.success || stale || mutation.isPending) return
          mutation.mutate(
            { action: 'saveDecoy', draft: parsed.data },
            {
              onSuccess: (result) => {
                if (!result.decoy) return
                setSaved(result.decoy)
                set(result.decoy)
                if (!initial.id) void navigate({ search: { edit: result.decoy.id }, ignoreBlocker: true })
              },
            },
          )
        }}
      >
        <fieldset disabled={mutation.isPending} className="lu-fields">
          <label>
            Name in the console
            <input
              required
              maxLength={80}
              value={draft.name}
              onChange={(e) => set({ ...draft, name: e.target.value })}
            />
          </label>
          {draft.kind === 'artifact' && (
            <>
              <label>
                Workspace slug
                <input
                  required
                  pattern="[a-z0-9][a-z0-9\-]{0,39}"
                  value={draft.workspace}
                  onChange={(e) => set({ ...draft, workspace: e.target.value })}
                />
                <small>Lowercase letters, digits and hyphens.</small>
              </label>
              <label className="lu-full lu-flex">
                <input
                  type="checkbox"
                  checked={draft.linked}
                  onChange={(e) => set({ ...draft, linked: e.target.checked })}
                />
                Include a linked manifest and report
              </label>
            </>
          )}
          {draft.kind === 'resource' && (
            <>
              <label>
                Resource title
                <input
                  required
                  maxLength={120}
                  value={draft.title}
                  onChange={(e) => set({ ...draft, title: e.target.value })}
                />
              </label>
              <label>
                Fictional ticket
                <Select
                  value={draft.ticket}
                  onChange={(e) => {
                    const ticket = ticketNumbers.find((number) => number === e.target.value)
                    if (ticket) set({ ...draft, ticket })
                  }}
                >
                  {ticketNumbers.map((ticket) => (
                    <option key={ticket}>{ticket}</option>
                  ))}
                </Select>
              </label>
            </>
          )}
          {(draft.kind === 'resource' || (draft.kind === 'artifact' && draft.linked)) && (
            <label className="lu-full">
              Report text
              <textarea
                required
                rows={5}
                maxLength={2048}
                value={draft.report}
                onChange={(e) => set({ ...draft, report: e.target.value })}
              />
            </label>
          )}
          {draft.kind === 'canary' && (
            <>
              <label>
                Link label
                <input
                  required
                  maxLength={120}
                  value={draft.label}
                  onChange={(e) => set({ ...draft, label: e.target.value })}
                />
              </label>
              <label>
                Expires after (minutes)
                <input
                  type="number"
                  required
                  min={1}
                  max={1440}
                  value={draft.minutes || ''}
                  onChange={(e) => set({ ...draft, minutes: Number(e.target.value) })}
                />
              </label>
            </>
          )}
        </fieldset>
        <div className="lu-flex">
          <button
            type="submit"
            className={primary}
            disabled={!parsed.success || stale || mutation.isPending || (!!initial.id && !dirty)}
          >
            {initial.id ? 'Save changes' : 'Create decoy'}
          </button>
          {stale && (
            <button
              type="button"
              className={secondary}
              onClick={() => {
                setSaved(initial)
                set(initial)
              }}
            >
              Load latest version
            </button>
          )}
          {initial.id && (
            <button
              type="button"
              className={secondary}
              disabled={attached.length > 0 || stale || mutation.isPending}
              onClick={() => confirm(true)}
            >
              Delete
            </button>
          )}
        </div>
        {stale && <p role="alert">This decoy changed while you were editing.</p>}
        {!deleting && mutation.error && <p role="alert">{mutation.error.message}</p>}
      </form>
      {initial.id && (
        <div className="lu-box">
          <strong>Attached lures</strong>
          {attached.length ? (
            <ul>
              {attached.map((lure) => (
                <li key={lure.id}>
                  <Link to="/lures/$id" params={{ id: lure.id }} hash="lure-decoys">
                    {lure.name}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p>Choose this decoy from an HTTP or MCP lure’s Decoys settings.</p>
          )}
        </div>
      )}
      {deleting && (
        <Modal alert title={`Delete ${initial.name}?`} close={() => confirm(false)}>
          <p>Recorded activity stays in Events until retention removes it.</p>
          {mutation.error && <p role="alert">{mutation.error.message}</p>}
          <footer className="lu-flex">
            <button
              type="button"
              className={secondary}
              onClick={(event) => event.currentTarget.closest('dialog')?.close()}
            >
              Cancel
            </button>
            <button
              type="button"
              className="button lu-delete"
              disabled={mutation.isPending}
              onClick={() => {
                mutation.mutate(
                  { action: 'deleteDecoy', id: initial.id, version: initial.version },
                  {
                    onSuccess: () => void navigate({ search: {}, ignoreBlocker: true }),
                  },
                )
              }}
            >
              Delete decoy
            </button>
          </footer>
        </Modal>
      )}
      {blocker.status === 'blocked' && <DiscardChanges stay={blocker.reset} discard={blocker.proceed} />}
    </Section>
  )
}
