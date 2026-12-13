import { useIsFetching } from '@tanstack/react-query'
import { Outlet, useRouterState } from '@tanstack/react-router'
import { Suspense } from 'react'
import { rangeFor } from '../lib/overview'
import { EmptyGrid } from './overview/CaptureField'
import { useDelayed } from './useDelayed'
import '../overview.css'
import '../retention.css'
import '../sessions.css'

const pages = {
  '/': 'Overview',
  '/analytics': 'Analytics',
  '/events': 'Events',
  '/sessions': 'Sessions',
  '/lures': 'Lures',
  '/lures/experiments': 'Experiments',
  '/retention': 'Retention',
}

export function SkeletonRows({ count = 5 }: { count?: number }) {
  return (
    <div className="skeleton-rows" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholder positions never reorder
        <div key={i}>
          <i />
          <i />
          <i />
        </div>
      ))}
    </div>
  )
}

export function RetentionSkeleton() {
  return (
    <div className="retention" role="status" aria-label="Loading retention" data-page-skeleton>
      <div className="toolbar">
        <h1>Retention</h1>
      </div>
      <div className="rt-strip">
        {['Events', 'Evidence', 'Oldest event', 'On disk', 'Next cleanup'].map((label) => (
          <div key={label}>
            {label}
            <i className="rt-block" />
          </div>
        ))}
      </div>
      <div className="rt-layout">
        <div className="rt-settings">
          {['Limits', 'Capture', 'Delete now'].map((label) => (
            <section key={label}>
              <h2>{label}</h2>
              <i className="rt-block" />
            </section>
          ))}
        </div>
        <div className="rt-rail">
          <section>
            <h2>On disk</h2>
            <i className="rt-block" />
          </section>
          <section>
            <h2>Purge history</h2>
            <i className="rt-block" />
          </section>
        </div>
      </div>
    </div>
  )
}

function PageSkeleton({ path }: { path: string }) {
  if (path === '/retention') return <RetentionSkeleton />
  const conversation = path.startsWith('/sessions/')
  const title = conversation ? 'Conversation' : pages[path as keyof typeof pages]
  if (path === '/')
    return (
      <div className="overview" role="status" aria-label="Loading overview" data-page-skeleton>
        <div className="toolbar">
          <h1>Overview</h1>
        </div>
        <div className="ov-inventory">
          <div className="ov-placeholder" />
        </div>
        <div className="ov-hero">
          <div className="ov-chart">
            <EmptyGrid range={rangeFor('7d', new Date())} />
          </div>
          <div className="ov-numbers">
            <div className="ov-placeholder" />
          </div>
        </div>
        <div className="ov-bottom">
          <section>
            <div className="ov-placeholder" />
          </section>
          <section>
            <div className="ov-placeholder" />
          </section>
        </div>
      </div>
    )
  return (
    <div className="page-skeleton" role="status" data-page-skeleton>
      <div className="toolbar">
        <h1>{title}</h1>
        <span className="sr-only"> Loading…</span>
      </div>
      <div aria-hidden="true" className={path === '/sessions' ? 'sl-loading' : undefined}>
        {conversation ? (
          <div className="skeleton-report">
            <SkeletonRows count={2} />
            <SkeletonRows count={2} />
            <SkeletonRows count={2} />
          </div>
        ) : path === '/sessions' ? (
          <div className="sl-layout">
            <div className="sl-list">
              <SkeletonRows count={3} />
            </div>
            <div className="sl-preview" />
          </div>
        ) : path === '/events' ? (
          <>
            <div className="skeleton-filters">
              <i />
            </div>
            <SkeletonRows count={12} />
          </>
        ) : path === '/lures/experiments' ? (
          <>
            <div className="report-section">
              <h2>Compare results</h2>
              <SkeletonRows count={2} />
            </div>
            <div className="skeleton-report">
              <h2>Run history</h2>
              <SkeletonRows count={8} />
            </div>
          </>
        ) : (
          ['agent', 'openai', 'mcp'].map((id) => (
            <div className="report-section" key={id}>
              <i />
              <SkeletonRows count={4} />
            </div>
          ))
        )}
      </div>
    </div>
  )
}

export function Workspace() {
  const current = useRouterState({ select: (s) => s.resolvedLocation?.pathname })
  const target = useRouterState({ select: (s) => s.location.pathname })
  const pending = useRouterState({ select: (s) => s.isLoading })
  const fetching = useIsFetching({
    predicate: (q) => !['shell', 'listener', 'overview-hour'].includes(String(q.queryKey[0])),
  })
  const switching = useDelayed(
    pending && !!current && current !== target && (Object.hasOwn(pages, target) || target.startsWith('/sessions/')),
    500,
  )
  const updating = useDelayed((pending && current === target) || fetching > 0, 500)
  return (
    <>
      {updating && !switching && (
        <span className="workspace-refresh" role="status">
          Updating…
        </span>
      )}
      {switching ? (
        <PageSkeleton path={target} />
      ) : (
        <Suspense fallback={<PageSkeleton path={target} />}>
          <Outlet />
        </Suspense>
      )}
    </>
  )
}
