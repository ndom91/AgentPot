import { Link } from '@tanstack/react-router'
import { shortDuration } from '../../lib/listener'
import { day, type LimitKey, type Limits, limitError, limitFields, MiB, type Selection } from '../../lib/retention'
import type { Preview } from '../../server/retention-report'
import { Bytes, clock, count, ExportSelection, Meter, num, percent, type Report, stamp } from './shared'

function usage({ usage, now }: Report, limits: Limits) {
  const oldest = usage.oldest ? Date.parse(usage.oldest) : null
  const age = oldest === null ? 0 : Math.max(0, now - oldest)
  const expires =
    oldest === null || limitError(limitFields[0], limits.days)
      ? null
      : new Date(oldest + limits.days * day).toISOString()
  return {
    age,
    expires,
    ratios: {
      days: age / (limits.days * day),
      maxEvents: usage.events / limits.maxEvents,
      maxMiB: usage.evidenceBytes / (limits.maxMiB * MiB),
    },
  }
}
export function NextCleanup({ data }: { data: Report }) {
  return (
    <div className="rt-next" data-failed={!!data.lastCleanup?.error}>
      Next cleanup
      <div>{clock(data.nextCleanup, false)} UTC</div>
      <small>hourly, and after every new event</small>
    </div>
  )
}
export function UsageStrip({ data }: { data: Report }) {
  const { limits, usage: u, disk } = data
  const { ratios, age, expires } = usage(data, limits)
  return (
    <div className="rt-strip">
      <div>
        Events
        <div>
          {num(u.events)} <span>of {num(limits.maxEvents)}</span>
        </div>
        <Meter ratio={ratios.maxEvents} label="Event cap" />
        <small>{percent(ratios.maxEvents)} of the event cap</small>
      </div>
      <div>
        Evidence
        <div>
          <Bytes value={u.evidenceBytes} />{' '}
          <span>
            of <Bytes value={limits.maxMiB * MiB} />
          </span>
        </div>
        <Meter ratio={ratios.maxMiB} label="Evidence cap" />
        <small>{percent(ratios.maxMiB)} of the evidence cap</small>
      </div>
      <div>
        Oldest event
        <div>
          {expires ? shortDuration(age) : '—'} <span>of {count(limits.days, 'day')}</span>
        </div>
        <Meter ratio={ratios.days} label="Retention window" />
        <small>{expires ? `leaves ${stamp(expires)}` : 'No events stored'}</small>
      </div>
      <div>
        On disk
        <div>
          <Bytes value={disk.databaseBytes + disk.walBytes} />
        </div>
        <small>
          database <Bytes value={disk.databaseBytes} /> · log <Bytes value={disk.walBytes} />
        </small>
      </div>
      <NextCleanup data={data} />
    </div>
  )
}

export function byLure(p: Preview) {
  return p.byLure.map((l) => `${l.name} ${num(l.count)}`).join(' · ')
}
function Impact({ selection, p }: { selection: Selection; p: Preview }) {
  const { removed, partial } = p.sessions
  const link = (session: (typeof removed)[number]) => (
    <Link to="/sessions/$id" params={{ id: session.key }} title={session.id}>
      <bdi>{session.id.slice(0, 8)}</bdi>
    </Link>
  )
  return (
    <div className="rt-impact" role="status">
      <strong className="rt-dot">
        Saving deletes the {num(p.deletes)} oldest {p.deletes === 1 ? 'event' : 'events'} now.
      </strong>
      <dl>
        <dt>From</dt>
        <dd>{p.from && stamp(p.from, true)}</dd>
        <dt>To</dt>
        <dd>{p.to && stamp(p.to, true)}</dd>
        <dt>By lure</dt>
        <dd>{byLure(p)}</dd>
        <dt>Sessions</dt>
        <dd>
          {removed.map((s, i) => (
            <span key={s.key}>
              {i ? ', ' : ''}
              {link(s)}
            </span>
          ))}
          {!!removed.length && (removed.length === 1 ? ' is removed entirely' : ' are removed entirely')}
          {partial.map((s, i) => (
            <span key={s.key}>
              {i || removed.length ? '; ' : ''}
              {link(s)} keeps {num(s.kept)} of {count(s.total)}
            </span>
          ))}
          {!removed.length && !partial.length && 'None'}
        </dd>
        <dt>Visitor inputs</dt>
        <dd>{num(p.visitorInputs)} affected</dd>
        {!!p.runs && (
          <>
            <dt>Evaluation runs</dt>
            <dd>{num(p.runs)} removed</dd>
          </>
        )}
      </dl>
      <div className="rt-flex">
        <ExportSelection selection={selection} preview={p} />
        <p>JSON, the same format as Events export. Do it before saving.</p>
      </div>
    </div>
  )
}
export type Values = Record<LimitKey, string>
export function LimitSettings({
  data,
  values,
  selection,
  edit,
  preview,
}: {
  data: Report
  values: Values
  selection: { limits: Limits; stripContent: boolean }
  edit: (key: LimitKey, value: string) => void
  preview?: Preview
}) {
  const { ratios, expires, age } = usage(data, selection.limits)
  const { events, evidenceBytes } = data.usage
  const current = usage(data, data.limits)
  const acting = limitFields.filter((f) => current.ratios[f.key] > 1).map((f) => f.label.toLowerCase())
  function detail(key: LimitKey) {
    const over = ratios[key] > 1
    if (key === 'days')
      return expires
        ? `${shortDuration(age)} old · ${over ? 'over the new window' : `leaves ${stamp(expires)}`}`
        : 'No events stored'
    return (
      <>
        {key === 'maxEvents' ? num(events) : <Bytes value={evidenceBytes} />} stored ·{' '}
        {over ? (
          <>
            {key === 'maxEvents' ? (
              num(events - selection.limits.maxEvents)
            ) : (
              <Bytes value={evidenceBytes - selection.limits.maxMiB * MiB} />
            )}{' '}
            over the new cap
          </>
        ) : (
          percent(ratios[key])
        )}
      </>
    )
  }
  return (
    <section>
      <h2>Limits</h2>
      <p>How much evidence AgentPot keeps before it removes the oldest.</p>
      <div className="rt-limit rt-labels" aria-hidden="true">
        <span>Limit</span>
        <span>Keep at most</span>
        <span>Now</span>
      </div>
      {limitFields.map((field) => {
        const { key, label, min, max, unit, hint } = field
        const error = limitError(field, selection.limits[key])
        const edited = selection.limits[key] !== data.limits[key]
        return (
          <div className="rt-limit" key={key}>
            <div>
              <label htmlFor={`rt-${key}`}>{label}</label>
              <p>{hint}</p>
            </div>
            <div>
              <div className="rt-input">
                <input
                  type="number"
                  id={`rt-${key}`}
                  name={key}
                  min={min}
                  max={max}
                  inputMode="numeric"
                  value={values[key]}
                  aria-invalid={!!error}
                  aria-describedby={`rt-unit-${key}${error ? ` rt-error-${key}` : ''}`}
                  onChange={(event) => edit(key, event.target.value)}
                />
                <span id={`rt-unit-${key}`}>{unit}</span>
              </div>
              {error ? (
                <p id={`rt-error-${key}`} className="rt-warn">
                  {error}
                </p>
              ) : (
                edited && <small className="rt-edited rt-dot">edited · was {num(data.limits[key])}</small>
              )}
            </div>
            <div className={!error && ratios[key] > 1 ? 'rt-warn' : ''}>
              <Meter ratio={error ? 0 : ratios[key]} label={`Now · ${label}`} />
              <small>{error ? '—' : detail(key)}</small>
            </div>
          </div>
        )
      })}
      {preview?.deletes ? (
        <Impact p={preview} selection={selection} />
      ) : preview?.runs ? (
        <p className="rt-warn">Saving deletes {count(preview.runs, 'evaluation run')}.</p>
      ) : null}
      <p className="rt-foot">
        Older events are removed until all three limits are met. Cleanup runs at startup, every hour, when a limit
        changes and after each new event.{' '}
        {acting.length
          ? `Cleanup is due now: over the ${acting.join(' and ')}.`
          : current.ratios.maxEvents === 1
            ? 'The event cap acts first on the next new event. The oldest event will be removed.'
            : current.ratios.maxMiB === 1
              ? 'The evidence cap acts first when new evidence arrives.'
              : current.expires
                ? `The retention window acts first right now: if nothing else changes, the next removal is the oldest event at ${stamp(current.expires, true)}.`
                : 'No events are due for removal.'}
      </p>
    </section>
  )
}
