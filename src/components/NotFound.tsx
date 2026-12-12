import { Link, useLocation } from '@tanstack/react-router'
import { useMemo, useRef } from 'react'
import { type GridRect, LIT, layoutField, pixelText } from '../lib/field'
import { describeMissing } from '../lib/not-found'
import { allRequests } from '../lib/requests'
import { EmptyState } from './EmptyState'
import { GridField, useGridSize, usePhone, useSnappedRows } from './GridField'
import { useShell } from './useShell'
import '../errors.css'

const DIGITS_ROW = 3
// The panel's background reaches one cell past its text on every side, so the text sits at
// column 4 / row 9 with a full cell of clear space around it, not just the grid's 5px gap.
const PANEL_ROW = 8
const PANEL_COLS = 17

export function Removed({ entity, id }: { entity: 'Session' | 'Event'; id: string }) {
  const days = useShell()?.policy.days
  const window = days
    ? `Retention keeps ${days} ${days === 1 ? 'day' : 'days'}, so it may have been removed, or it never existed.`
    : 'It may have been removed, or it never existed.'
  return (
    <EmptyState
      heading="h1"
      kind="removed"
      title={
        <>
          {entity} <bdi title={id}>{id.slice(0, 8)}</bdi> isn't stored
        </>
      }
      lead={window}
      secondaryActions={
        <>
          {entity === 'Session' ? (
            <Link className="button button-secondary" to="/sessions" search={{}}>
              Sessions
            </Link>
          ) : (
            <Link className="button button-secondary" to="/events" search={allRequests}>
              Events
            </Link>
          )}
          <Link className="button button-ghost" to="/retention">
            Retention settings
          </Link>
        </>
      }
    />
  )
}

export function NotFound() {
  const pathname = useLocation({ select: (location) => location.pathname })
  const { path, id, message } = describeMissing(pathname)
  if (id) return <Removed entity={pathname.startsWith('/sessions/') ? 'Session' : 'Event'} id={id} />
  return <UnknownPage path={path} message={message} />
}
function UnknownPage({ path, message }: { path: string; message: string }) {
  const phone = usePhone()
  const page = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const { cols, rows } = useGridSize(page)
  const panelRows = useSnappedRows(panel, body)

  const { cells, panels } = useMemo(() => {
    const left = phone ? 1 : 4
    const bait = { col: left + 5, row: DIGITS_ROW + 2 }
    const panels: GridRect[] = [
      { col: left - 1, row: DIGITS_ROW - 1, cols: 13, rows: 7 },
      phone
        ? { col: 0, row: PANEL_ROW, cols, rows: Number.POSITIVE_INFINITY }
        : { col: left - 1, row: PANEL_ROW, cols: PANEL_COLS, rows: panelRows },
    ]
    const scatter = cols
      ? layoutField({ cols, rows, lit: bait, trailLength: 0, visitorCount: 7, panels, hideLit: true })
      : []
    return { cells: [...scatter, ...pixelText('404', left, DIGITS_ROW), { ...bait, fill: LIT }], panels }
  }, [phone, cols, rows, panelRows])

  return (
    <div className="grid-page not-found" ref={page}>
      <GridField cells={cells} wander={cols ? { cols, rows, panels } : undefined} />
      <section className="grid-panel not-found-panel" ref={panel} aria-labelledby="not-found-heading">
        <div className="not-found-body" ref={body}>
          <p className="grid-eyebrow">404 · not found</p>
          <h1 id="not-found-heading">
            <span>The bait's still here.</span> <span>Nothing else is.</span>
          </h1>
          <p className="not-found-message">{message}</p>
          <code className="request-chip">GET {path} → 404</code>
          <div className="grid-actions">
            <Link className="button button-primary" to="/" search={{}}>
              Go to Overview
            </Link>
            <Link className="button button-secondary" to="/events" search={{}}>
              Search events
            </Link>
          </div>
          <p className="not-found-footnote">
            Unknown paths on the decoy get logged as evidence. This one hit the console, so it didn't. You're welcome.
          </p>
        </div>
      </section>
    </div>
  )
}
