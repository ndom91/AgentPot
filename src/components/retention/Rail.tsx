import { EmptyState } from '../EmptyState'
import { NextCleanup } from './Limits'
import { Bytes, clock, count, num, type Report, stamp, useAction } from './shared'

export function compacting(data: Report) {
  return data.compaction?.state === 'pending' || data.compaction?.state === 'running'
}

function Failure({ data }: { data: Report }) {
  const action = useAction('/cleanup')
  const last = data.lastCleanup
  if (!last?.error) return null
  return (
    <section className="rt-note" role="alert">
      <strong className="rt-dot">Last cleanup didn't finish.</strong>
      <div>
        {clock(last.timestamp)} UTC ·{' '}
        {last.error === 'SQLITE_BUSY' ? 'The database was busy.' : 'SQLite could not complete cleanup.'} Nothing was
        removed. It retries after the next event or at {clock(data.nextCleanup, false)} UTC.
      </div>
      <div className="rt-flex">
        <button
          type="button"
          className="button button-secondary"
          disabled={action.isPending || compacting(data)}
          onClick={() => action.mutate({})}
        >
          Run cleanup now
        </button>
        <small>
          {last.errorId} · {last.error}
        </small>
      </div>
      {action.error && <p>{action.error.message}</p>}
    </section>
  )
}

function Compaction({ data }: { data: Report }) {
  const action = useAction('/compact')
  const { databaseBytes, walBytes } = data.disk
  const job = data.compaction
  const running = compacting(data) || action.isPending
  const ratio = databaseBytes ? walBytes / databaseBytes : 0
  return (
    <>
      {!running && ratio > 2 && (
        <div className="rt-compact">
          The write-ahead log is {Number(ratio.toFixed(1))}× the database file. It folds back in at the next checkpoint.
          <div className="rt-flex">
            <button
              type="button"
              className="button button-secondary"
              disabled={running}
              onClick={() => action.mutate({})}
            >
              Checkpoint and compact
            </button>
            <p>Runs VACUUM. Capture pauses while it runs.</p>
          </div>
        </div>
      )}
      {action.error && <p role="alert">{action.error.message}</p>}
      {running ? (
        <div className="rt-compact" role="status">
          <div className="rt-between">
            <strong>Compacting…</strong>
            {job && <small>started {clock(job.started)}</small>}
          </div>
          <progress aria-label="Compacting database" />
          <p>The decoy keeps answering. New events are held in memory and written when compaction ends.</p>
        </div>
      ) : job?.state === 'finished' || job?.state === 'failed' ? (
        <div className="rt-result" role="status">
          {job.state === 'finished' ? (
            <>
              <strong>Compacted at {clock(job.at)} UTC</strong>
              <code>
                <Bytes value={job.before.databaseBytes + job.before.walBytes} /> →{' '}
                <Bytes value={job.after.databaseBytes + job.after.walBytes} /> on disk · write-ahead log{' '}
                <Bytes value={job.after.walBytes} />
              </code>
            </>
          ) : (
            <p role="alert">Compaction failed. {job.errorId}</p>
          )}
          {!!job.dropped && <p role="alert">Queue full. Dropped {count(job.dropped)}.</p>}
        </div>
      ) : null}
    </>
  )
}

function OnDisk({ data }: { data: Report }) {
  const { databaseBytes: db, walBytes: wal } = data.disk
  const total = db + wal
  const files = [
    { name: 'Database file', bytes: db },
    { name: 'Write-ahead log', bytes: wal },
  ]
  return (
    <section>
      <div className="rt-between">
        <h2>On disk</h2>
        <code>
          <Bytes value={total} />
        </code>
      </div>
      <div role="img" aria-label={`Database ${num(db)} bytes, write-ahead log ${num(wal)} bytes`} className="rt-disk">
        {files.map((f) => (
          <span key={f.name} title={`${f.name}: ${num(f.bytes)} bytes`} style={{ flex: f.bytes }} />
        ))}
      </div>
      <div className="rt-legend">
        {files.map((f) => (
          <div key={f.name}>
            <i />
            {f.name}
            <Bytes value={f.bytes} />
            <small>{total ? Math.round((f.bytes / total) * 100) : 0} %</small>
          </div>
        ))}
        <div>
          <i />
          <span>
            Counted as evidence <span className="rt-hint">(inside the database)</span>
          </span>
          <Bytes value={data.usage.evidenceBytes} />
        </div>
      </div>
      <Compaction data={data} />
      <p>
        The evidence cap counts content and request metadata. Disk usage is higher: indexes, free pages and the log
        aren't counted.
      </p>
      <NextCleanup data={data} />
    </section>
  )
}

function History({ data }: { data: Report }) {
  const { purges, checks } = data
  return (
    <section>
      <div className="rt-between">
        <h2 id="rt-history" tabIndex={-1}>
          Purge history
        </h2>
        <small>
          {purges.length
            ? `${count(purges.reduce((n, row) => n + row.removed, 0))} removed in 30 days`
            : 'last 30 days'}
        </small>
      </div>
      {purges.length ? (
        <>
          <table className="rt-history">
            <thead>
              <tr>
                <th>UTC</th>
                <th>Reason</th>
                <th>Removed</th>
                <th>Trigger</th>
              </tr>
            </thead>
            <tbody>
              {purges.map((p) => (
                <tr key={p.id}>
                  <td>
                    <time dateTime={p.timestamp}>{stamp(p.timestamp, true).slice(0, -4)}</time>
                  </td>
                  <td>{p.reason}</td>
                  <td>
                    {num(p.removed)}
                    {!!p.removedRuns && <div>{count(p.removedRuns, 'run')}</div>}
                    {!!p.stripped && <div>{num(p.stripped)} stripped</div>}
                  </td>
                  <td>{p.actor ?? p.trigger ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>Purges by a person name them. Counts only, never the deleted content.</p>
        </>
      ) : (
        <>
          <EmptyState compact heading="h3" kind="none-yet" title="No events removed yet." />
          <p>Recent cleanup checks · UTC</p>
          {checks.map((c) => (
            <div className="rt-check" key={c.id}>
              <time dateTime={c.timestamp} title={stamp(c.timestamp, true)}>
                {clock(c.timestamp)}
              </time>
              {c.trigger}
              <span>{c.error ? 'failed' : c.removed ? `${count(c.removed)} removed` : 'nothing to remove'}</span>
            </div>
          ))}
        </>
      )}
    </section>
  )
}
export function Rail({ data }: { data: Report }) {
  return (
    <aside className="rt-rail" aria-label="Storage and cleanup">
      <Failure data={data} />
      <OnDisk data={data} />
      <History data={data} />
    </aside>
  )
}
