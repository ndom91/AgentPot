import { useQuery } from '@tanstack/react-query'
import { type ErrorComponentProps, Link, useLocation, useRouter } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { newErrorId, readErrorId, topFrames } from '../lib/error-id'
import { type GridRect, layoutField, PITCH } from '../lib/field'
import { listenerState, shortDuration } from '../lib/listener'
import { requestPath } from '../lib/not-found'
import { getListener } from '../server/listener'
import { reportConsoleError } from '../server/report-error'
import { GridField, type Shard, useGridSize, usePhone, useSnappedRows } from './GridField'
import '../errors.css'

const DANGER = '#f08a84'
const DANGER_DARK = '#b4544e'
const PANEL_COLS = 11
const PHONE_ROWS = 6

// Offsets in px from the cell's top-left corner. No rotation, no animation.
const SHATTER: Omit<Shard, 'col' | 'row'>[] = [
  { x: 4, y: 3, size: 13, fill: DANGER },
  { x: 24, y: -4, size: 9, fill: DANGER },
  { x: -3, y: 21, size: 10, fill: DANGER_DARK },
  { x: 22, y: 18, size: 12, fill: DANGER },
  { x: 14, y: 36, size: 5, fill: DANGER_DARK },
]

const status = {
  listening: { label: 'Decoy listening', tone: 'ok' },
  down: { label: 'Decoy not listening', tone: 'danger' },
  unknown: { label: 'Decoy status unknown', tone: 'unknown' },
} as const

// A late heartbeat means the decoy stopped without recording it, so it counts as not listening.
function statusKey(state: ReturnType<typeof listenerState>): keyof typeof status {
  if (state === 'listening') return 'listening'
  if (state === 'down' || state === 'late') return 'down'
  return 'unknown'
}

// Errors the browser saw first get an ID here. Keyed by the error object so re-renders keep it.
const clientIds = new WeakMap<object, string>()

function clientErrorId(error: unknown) {
  if (typeof error !== 'object' || error === null) return newErrorId()
  let id = clientIds.get(error)
  if (!id) {
    id = newErrorId()
    clientIds.set(error, id)
  }
  return id
}

function useErrorId(error: unknown) {
  const tagged = readErrorId(error instanceof Error ? error.message : String(error))
  const [fallback] = useState(() => tagged.id ?? clientErrorId(error))
  return { id: tagged.id ?? fallback, message: tagged.message, fromServer: !!tagged.id }
}

function DecoyStatus() {
  const listener = useQuery({
    queryKey: ['error-page-listener'],
    // Short timeout: this page must render even when the data layer is what broke.
    queryFn: ({ signal }) => getListener({ signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]) }),
    retry: false,
    refetchInterval: 5000,
    gcTime: 0,
  })
  const [now, setNow] = useState<number>()
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const snapshot = listener.isError ? null : listener.data
  const state = snapshot ? listenerState(snapshot.decoy, snapshot.now) : 'unavailable'
  const key = statusKey(state)
  const checked = listener.dataUpdatedAt || listener.errorUpdatedAt
  return (
    <div className="decoy-line" role="status" data-tone={status[key].tone}>
      <span className="decoy-line-label">
        <i aria-hidden="true" />
        {listener.isPending ? 'Checking decoy…' : status[key].label}
      </span>
      <span className="decoy-line-meta">
        {snapshot?.decoy?.address ?? '—'}
        {checked > 0 && now !== undefined && ` · checked ${shortDuration(now - checked)} ago`}
      </span>
    </div>
  )
}

function CopyId({ id }: { id: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <button
      type="button"
      className="button button-secondary error-copy"
      onClick={() => {
        void navigator.clipboard?.writeText(id).then(() => setCopied(true))
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

/** Full-screen console error page. Rendered outside (and over) the app shell, so it works when the shell failed. */
export function ConsoleError({ error, reset }: ErrorComponentProps) {
  const router = useRouter()
  const path = useLocation({ select: (location) => location.pathname })
  const { id, message, fromServer } = useErrorId(error)
  const [when] = useState(() => new Date())
  const name = error instanceof Error ? error.name : 'Error'
  const frames = import.meta.env.DEV && error instanceof Error ? topFrames(error.stack) : []
  const requestLine = `GET ${requestPath(path)} → 500`

  const phone = usePhone()
  const page = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const { cols, rows } = useGridSize(page)
  const panelRows = useSnappedRows(panel, body, !phone)
  const [panelCol, setPanelCol] = useState(13)

  // The panel's column depends on the viewport width; re-read it whenever the grid resizes.
  useEffect(() => {
    if (cols && panel.current) setPanelCol(Math.round(panel.current.offsetLeft / PITCH))
  }, [cols])

  // Browser-only errors never passed through the server middleware, so log them from here.
  useEffect(() => {
    if (fromServer) return
    void reportConsoleError({
      data: {
        id,
        path: path.slice(0, 200),
        name: name.slice(0, 100),
        message: message.slice(0, 1000),
        frames: topFrames(error instanceof Error ? error.stack : undefined).map((f) => f.slice(0, 300)),
      },
    }).catch(() => {})
  }, [fromServer, id, path, name, message, error])

  // Keep keyboard and screen reader users out of the shell this page covers.
  useEffect(() => {
    const shell = document.querySelector('.app-shell')
    shell?.setAttribute('inert', '')
    return () => shell?.removeAttribute('inert')
  }, [])

  const { cells, shards, wander } = useMemo(() => {
    if (!cols) return { cells: [], shards: [], wander: undefined }
    const lit = phone ? { col: Math.max(1, cols - 3), row: 3 } : { col: panelCol - 2, row: 8 }
    const panels: GridRect[] = phone
      ? [
          { col: 0, row: 0, cols: 5, rows: 2 },
          { col: 0, row: PHONE_ROWS, cols, rows: Number.POSITIVE_INFINITY },
        ]
      : [
          { col: 1, row: 1, cols: 5, rows: 1 },
          // The panel plus the clear cell around it (see .console-error-panel's box-shadow).
          { col: panelCol - 1, row: 3, cols: PANEL_COLS + 2, rows: panelRows + 2 },
          { col: cols - 5, row: rows - 2, cols: 4, rows: 1 },
        ]
    return {
      cells: layoutField({
        cols,
        rows,
        lit,
        trailLength: phone ? 7 : Math.min(12, lit.col),
        visitorCount: phone ? 4 : 7,
        visitorRows: phone ? PHONE_ROWS : undefined,
        panels,
        hideLit: true,
      }),
      shards: SHATTER.map((shard) => ({ ...shard, ...lit })),
      // The shattered cell isn't in `cells`, so keep wandering visitors off it explicitly.
      wander: {
        cols,
        rows: phone ? PHONE_ROWS : rows,
        panels: [...panels, { col: lit.col, row: lit.row, cols: 1, rows: 1 }],
      },
    }
  }, [phone, cols, rows, panelCol, panelRows])

  return (
    <div className="grid-page console-error" ref={page}>
      <GridField cells={cells} shards={shards} wander={wander} />
      <div className="auth-panel auth-brand">
        <img src="/logo-mark.svg" width="20" height="20" alt="" />
        <span>AgentPot</span>
      </div>
      <p className="auth-panel auth-version">
        AgentPot <strong>{import.meta.env.AGENTPOT_COMMIT}</strong>
      </p>
      <main className="console-error-panel" ref={panel} aria-labelledby="console-error-heading">
        <div className="console-error-body" ref={body}>
          <div className="console-error-intro">
            <p className="grid-eyebrow console-error-eyebrow">500 · console error</p>
            <h1 id="console-error-heading">We were supposed to be the trap.</h1>
            <p>
              The console hit an error loading this page. The decoy runs as a separate listener and is still recording.
            </p>
          </div>
          <DecoyStatus />
          <dl className="console-error-facts">
            <div>
              <dt>Error ID</dt>
              <dd>
                <code>{id}</code>
                <CopyId id={id} />
              </dd>
            </div>
            <div>
              <dt>When</dt>
              <dd>
                <time dateTime={when.toISOString()}>{when.toISOString().slice(11, 19)} UTC</time>
              </dd>
            </div>
          </dl>
          <details className="console-error-details" open={import.meta.env.DEV}>
            <summary>Details for a bug report</summary>
            <pre>
              {[
                requestLine,
                import.meta.env.DEV ? `${name}: ${message}` : id,
                ...frames.map((frame) => `  ${frame}`),
              ].join('\n')}
            </pre>
          </details>
          <div className="grid-actions">
            <button
              type="button"
              className="button button-primary"
              onClick={() => {
                // Retry the failed loaders without a full reload; fall back to one if that throws.
                Promise.resolve(router.invalidate())
                  .then(() => reset?.())
                  .catch(() => window.location.reload())
              }}
            >
              Try again
            </button>
            <Link className="button button-secondary" to="/" search={{}} reloadDocument>
              Go to Overview
            </Link>
          </div>
        </div>
      </main>
    </div>
  )
}
