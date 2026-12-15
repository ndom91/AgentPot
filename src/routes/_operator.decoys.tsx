import { createFileRoute, Link } from '@tanstack/react-router'
import { useState } from 'react'
import { Checkbox } from '../components/Checkbox'
import { Modal, primary, type Registry, RegistryPage, secondary, Tag } from '../components/lures/Common'
import { firstError, Section } from '../components/lures/Fields'
import { UnsavedChanges } from '../components/lures/UnsavedChanges'
import { useRegistryMutation } from '../components/lures/useRegistryMutation'
import { PageSkeleton } from '../components/PageSkeleton'
import { Select } from '../components/Select'
import { type Decoy, decoyKinds, decoySchema, decoyTemplate, ticketNumbers } from '../lib/decoys'
import { decoySlot, kinds } from '../lib/lure-config'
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
        const initial = edit ? selected : kind ? decoyTemplate(kind) : undefined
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
              <div className="lu-decoy-inventory">
                <Section title="New decoy">
                  <div className="lu-cards lu-decoy-types">
                    {(Object.keys(decoyKinds) as Decoy['kind'][]).map((type) => (
                      <Link key={type} className="lu-box" to="/decoys" search={{ kind: type }}>
                        <strong>{decoyKinds[type]}</strong>
                        <small>{descriptions[type]}</small>
                      </Link>
                    ))}
                  </div>
                </Section>
                <Section title="Saved decoys">
                  {data.decoys.length === 0 && (
                    <p>Choose a type above to create a decoy, then attach it to a compatible lure.</p>
                  )}
                  <div className="lu-cards">
                    {data.decoys.map((item) => (
                      <Link key={item.id} className="lu-box" to="/decoys" search={{ edit: item.id }}>
                        <span className="lu-between">
                          <strong>{item.name}</strong> <Tag>{decoyKinds[item.kind]}</Tag>
                        </span>
                        <span>{data.decoyDetails[item.id]}</span>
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
              {initial && (
                <aside className="lu-rail lu-decoy-editor" key={initial.id || initial.kind}>
                  <Editor initial={initial} data={data} />
                </aside>
              )}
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
  const [draft, set] = useState(initial)
  const [saved, setSaved] = useState(initial)
  const [deleting, confirm] = useState(false)
  const mutation = useRegistryMutation()
  const navigate = Route.useNavigate()
  const attached = initial.id ? usage(data, initial.id) : []
  const parsed = decoySchema.safeParse(draft)
  const stale = saved.version !== initial.version && !mutation.isPending
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  const errors = Object.fromEntries(parsed.error?.issues.map((issue) => [issue.path[0], issue.message]) ?? [])
  function field(name: string) {
    return {
      name,
      'aria-invalid': !!errors[name],
      'aria-describedby': errors[name] ? `decoy-${name}-error` : undefined,
    }
  }
  function error(name: string) {
    return (
      errors[name] && (
        <small id={`decoy-${name}-error`} className="lu-warn" role="alert">
          {errors[name]}
        </small>
      )
    )
  }
  function load(item: Decoy) {
    set(item)
    setSaved(item)
  }
  return (
    <Section
      title={initial.id ? initial.name : `New ${draft.kind === 'canary' ? 'canary link' : decoyKinds[draft.kind]}`}
      note="Use fictional data. Attached lures serve these fields to visitors."
    >
      <UnsavedChanges dirty={dirty} />
      <form
        noValidate
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault()
          if (!parsed.success) return firstError()
          if (stale || mutation.isPending || (initial.id && !dirty)) return
          mutation.mutate(
            { action: 'saveDecoy', draft: parsed.data },
            {
              onSuccess: (result) => {
                if (!result.decoy) return
                if (initial.id) load(result.decoy)
                else void navigate({ search: { edit: result.decoy.id }, ignoreBlocker: true, replace: true })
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
              {...field('name')}
              value={draft.name}
              onChange={(e) => set({ ...draft, name: e.target.value })}
            />
            {error('name')}
          </label>
          {draft.kind === 'artifact' && (
            <>
              <label>
                Workspace slug
                <input
                  required
                  spellCheck={false}
                  {...field('workspace')}
                  value={draft.workspace}
                  onChange={(e) => set({ ...draft, workspace: e.target.value })}
                />
                {error('workspace')}
                {!errors.workspace && <small>Lowercase letters, digits and hyphens.</small>}
              </label>
              <label className="lu-full lu-flex">
                <Checkbox
                  name="linked"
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
                  {...field('title')}
                  value={draft.title}
                  onChange={(e) => set({ ...draft, title: e.target.value })}
                />
                {error('title')}
              </label>
              <label>
                Fictional ticket
                <Select
                  name="ticket"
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
                {...field('report')}
                value={draft.report}
                onChange={(e) => set({ ...draft, report: e.target.value })}
              />
              {error('report')}
            </label>
          )}
          {draft.kind === 'canary' && (
            <>
              <label>
                Link label
                <input
                  required
                  maxLength={120}
                  {...field('label')}
                  value={draft.label}
                  onChange={(e) => set({ ...draft, label: e.target.value })}
                />
                {error('label')}
              </label>
              <label>
                Expires after (minutes)
                <input
                  type="number"
                  required
                  min={1}
                  max={1440}
                  {...field('minutes')}
                  value={draft.minutes || ''}
                  onChange={(e) => set({ ...draft, minutes: Number(e.target.value) })}
                />
                {error('minutes')}
              </label>
            </>
          )}
        </fieldset>
        {!!attached.length && (
          <p>
            Saving updates {attached.length === 1 ? '1 attached lure' : `all ${attached.length} attached lures`}.
            {initial.kind === 'artifact' &&
              initial.linked &&
              ' Changing the configuration or report invalidates existing links. Renaming keeps them valid.'}
            {initial.kind === 'canary' &&
              ' Changing the label or expiry invalidates existing links. Renaming keeps them valid.'}
          </p>
        )}
        <div className="lu-flex lu-decoy-actions">
          <button type="submit" className={primary} disabled={stale || mutation.isPending || (!!initial.id && !dirty)}>
            {mutation.isPending && !deleting ? 'Saving…' : initial.id ? 'Save changes' : 'Create decoy'}
          </button>
          {stale && (
            <button type="button" className={secondary} onClick={() => load(initial)}>
              Load latest version
            </button>
          )}
          {dirty && !stale && (
            <button type="button" className={secondary} disabled={mutation.isPending} onClick={() => load(saved)}>
              Discard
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
        {mutation.isSuccess && !dirty && !stale && <p role="status">Decoy saved.</p>}
        {stale && <p role="alert">This decoy changed while you were editing.</p>}
        {!deleting && mutation.error && <p role="alert">{mutation.error.message}</p>}
      </form>
      {initial.id && <Attachments item={initial} data={data} attached={attached} />}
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
                mutation.mutate({ action: 'deleteDecoy', id: initial.id, version: initial.version })
              }}
            >
              Delete decoy
            </button>
          </footer>
        </Modal>
      )}
    </Section>
  )
}

function Attachments({ item, data, attached }: { item: Decoy; data: Registry; attached: Registry['lures'] }) {
  const available = data.lures.filter((lure) => decoySlot(lure.kind, item.kind) && !attached.includes(lure))
  const protocols = item.kind === 'canary' ? 'HTTP or MCP' : item.kind === 'resource' ? 'MCP' : 'HTTP'
  return (
    <div className="lu-box lu-attachments">
      <strong>Attached lures</strong>
      {attached.length ? (
        <>
          <ul>
            {attached.map((lure) => (
              <li key={lure.id}>
                <Link to="/lures/$id" params={{ id: lure.id }} hash="lure-decoys">
                  {lure.name}
                </Link>
              </li>
            ))}
          </ul>
          <p>Detach from all lures before deleting this decoy.</p>
        </>
      ) : (
        <p>Unattached · Works with {protocols} lures.</p>
      )}
      {available.length ? (
        <details>
          <summary>Attach to lure</summary>
          <p>Choose a lure to review the change before saving.</p>
          <ul>
            {available.map((lure) => {
              const current =
                lure.kind === 'http' || lure.kind === 'mcp'
                  ? lure.config[item.kind === 'canary' ? 'canaryId' : 'decoyId']
                  : undefined
              const replacement = data.decoys.find((d) => d.id === current)
              return (
                <li key={lure.id}>
                  <Link to="/lures/$id" params={{ id: lure.id }} search={{ attach: item.id }} hash="lure-decoys">
                    {lure.name} · {kinds[lure.kind]}
                  </Link>
                  {replacement && (
                    <small>
                      Replaces {replacement.name} · {data.decoyDetails[replacement.id]}
                    </small>
                  )}
                </li>
              )
            })}
          </ul>
        </details>
      ) : (
        !attached.length && (
          <Link to="/lures/new" search={{ kind: item.kind === 'resource' ? 'mcp' : 'http' }}>
            Create a compatible lure
          </Link>
        )
      )}
    </div>
  )
}
