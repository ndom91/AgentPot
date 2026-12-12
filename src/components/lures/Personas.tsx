import { useState } from 'react'
import { type Persona, personaSchema, personaWarning, unsafeText } from '../../lib/lure-config'
import { Modal, Options, primary, type Registry, secondary, Tag } from './Common'
import { useRegistryMutation } from './useRegistryMutation'

const fields = {
  name: 'Name',
  description: 'Description',
  tone: 'Tone',
  intro: 'Introduces itself',
  reply: 'Default reply',
  closing: 'Closing message',
  instructions: 'Server instructions',
  asks: 'Asks about',
  fits: 'Fits',
}
export function Picker({
  data,
  initial,
  close,
  choose,
  custom = false,
}: {
  data: Registry
  initial: Persona
  close: () => void
  choose?: (p: Persona) => void
  custom?: boolean
}) {
  const [selected, select] = useState(initial)
  const [copy, set] = useState(custom ? { ...initial, id: '', name: '', source: initial.name } : null)
  const mutation = useRegistryMutation()
  if (copy) {
    const warn = unsafeText(JSON.stringify(copy))
    return (
      <div className="lu-fields">
        {(Object.keys(fields) as (keyof typeof fields)[]).map((k) => (
          <label key={k}>
            {fields[k]}
            <textarea
              rows={2}
              value={copy[k]}
              aria-invalid={unsafeText(copy[k])}
              onChange={(e) => set({ ...copy, [k]: e.target.value })}
            />
          </label>
        ))}
        {warn && <p role="alert">{personaWarning}</p>}
        {mutation.error && <p role="alert">{mutation.error.message}</p>}
        <div className="lu-flex lu-full">
          <button
            type="button"
            className={primary}
            disabled={warn || mutation.isPending || !personaSchema.safeParse(copy).success}
            onClick={() =>
              mutation.mutate(
                { action: 'persona', persona: copy },
                {
                  onSuccess: (r) => {
                    if (r.persona) choose?.(r.persona)
                    close()
                  },
                },
              )
            }
          >
            Save persona
          </button>
          <button type="button" onClick={close}>
            Cancel
          </button>
        </div>
      </div>
    )
  }
  return (
    <div className="lu-picker">
      <Options
        label="Personas"
        index={data.personas.findIndex((p) => p.id === selected.id)}
        select={(i) => select(data.personas[i])}
        items={data.personas.map((p) => (
          <>
            <span className="lu-between">
              <strong>{p.name}</strong>
              <small>{p.source ? 'Custom' : 'Preset'}</small>
            </span>
            <small>{p.description}</small>
          </>
        ))}
      />
      <div className="lu-box">
        <strong>{selected.name}</strong> <Tag>{selected.source ? 'Custom' : 'Preset'}</Tag>
        <dl>
          <dt>Tone</dt>
          <dd>{selected.tone}</dd>
          <dt>Introduces itself</dt>
          <dd>{selected.intro}</dd>
          <dt>Default reply</dt>
          <dd>{selected.reply}</dd>
          <dt>Asks about</dt>
          <dd>{selected.asks}</dd>
          <dt>Never asks for</dt>
          <dd>Passwords, tokens or keys</dd>
          <dt>Fits</dt>
          <dd>{selected.fits}</dd>
        </dl>
        <p>Applying a persona replaces the texts it supplies and leaves endpoints, streaming, tools and steps alone.</p>
        <div className="lu-flex">
          {choose && (
            <button
              type="button"
              className={primary}
              onClick={() => {
                choose(selected)
                close()
              }}
            >
              Apply
            </button>
          )}
          <button
            type="button"
            className={secondary}
            onClick={() => set({ ...selected, id: '', name: `${selected.name} copy`, source: selected.name })}
          >
            Customize as a copy
          </button>
          <button type="button" onClick={close}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
export function Personas({ data }: { data: Registry }) {
  const [p, open] = useState<Persona | 'new'>()
  return (
    <section id="personas" className="lu-section">
      <div className="lu-between">
        <h2>Personas</h2>
        <button className={secondary} type="button" onClick={() => open('new')}>
          ＋ New persona
        </button>
      </div>
      <p>
        How a lure introduces itself and what its scripted text sounds like. Presets are read-only: customize a copy.
      </p>
      <div className="lu-personas">
        <div className="lu-person lu-labels">
          <span>Persona</span>
          <span>Kind</span>
          <span>Used by</span>
          <span>Introduces itself as</span>
        </div>
        {data.personas.map((item) => (
          <div key={item.id} className="lu-person">
            <strong>{item.name}</strong>
            <span>{item.source ? `Custom · copy of ${item.source}` : 'Preset'}</span>
            <span>
              {data.lures
                .filter((l) => l.personaId === item.id)
                .map((l) => l.name)
                .join(', ') || '—'}
            </span>
            <span>{item.intro}</span>
            <button type="button" onClick={() => open(item)}>
              Inspect
            </button>
          </div>
        ))}
      </div>
      {p && (
        <Modal title={p === 'new' ? 'New persona' : 'Inspect personas'} close={() => open(undefined)}>
          <Picker
            data={data}
            initial={p === 'new' ? data.personas[0] : p}
            custom={p === 'new'}
            close={() => open(undefined)}
          />
        </Modal>
      )}
    </section>
  )
}
