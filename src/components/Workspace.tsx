import { useIsFetching } from '@tanstack/react-query'
import { Outlet, useRouterState } from '@tanstack/react-router'
import { Suspense, useEffect, useState } from 'react'

export function WorkspaceError() {
  return (
    <section className="empty-state" role="alert">
      <h2>Could not load this page</h2>
      <p>Check your connection and try again.</p>
      <button className="button button-secondary" type="button" onClick={() => window.location.reload()}>
        Reload page
      </button>
    </section>
  )
}

export function useDelayed(active: boolean, delay = 150) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!active) {
      setVisible(false)
      return
    }
    const timer = setTimeout(() => setVisible(true), delay)
    return () => clearTimeout(timer)
  }, [active, delay])
  return active && visible
}

const pages = {
  '/': 'Overview',
  '/events': 'Events',
  '/sessions': 'Sessions',
  '/lures': 'Lures',
  '/evaluation': 'Evaluation',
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

function PageSkeleton({ path }: { path: string }) {
  const conversation = useRouterState({ select: (s) => path === '/sessions' && !!s.location.search.conversation })
  const title = conversation ? 'HTTP conversation' : pages[path as keyof typeof pages]
  return (
    <div className="page-skeleton" role="status">
      <div className="toolbar">
        <h1>{title}</h1>
        <span className="sr-only"> Loading…</span>
      </div>
      <div aria-hidden="true">
        {path === '/' ? (
          <>
            <div className="overview-grid metrics">
              {['Events', 'Sessions', 'Visitor inputs', 'Rejected requests'].map((label) => (
                <div key={label}>
                  {label}
                  <i />
                  <i />
                </div>
              ))}
            </div>
            <div className="skeleton-chart" />
            <div className="overview-tables">
              <SkeletonRows />
              <SkeletonRows />
            </div>
          </>
        ) : conversation ? (
          <div className="skeleton-report">
            <SkeletonRows count={2} />
            <SkeletonRows count={2} />
            <SkeletonRows count={2} />
          </div>
        ) : path === '/events' || path === '/sessions' ? (
          <>
            <div className="skeleton-filters">
              <i />
            </div>
            <SkeletonRows count={12} />
          </>
        ) : path === '/retention' ? (
          <div className="retention-columns">
            <div>
              <h2>Keep</h2>
              <SkeletonRows count={5} />
              <h2>Capture</h2>
              <SkeletonRows count={3} />
            </div>
            <div>
              <h2>What is stored</h2>
              <SkeletonRows count={4} />
              <h2>Storage</h2>
              <SkeletonRows count={4} />
            </div>
          </div>
        ) : path === '/evaluation' ? (
          <>
            <div className="report-section">
              <h2>Controlled experiments</h2>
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
  const fetching = useIsFetching({ predicate: (q) => !['shell', 'listener'].includes(String(q.queryKey[0])) })
  const changingHistory = useRouterState({
    select: (s) =>
      s.location.pathname === '/sessions' && s.location.search.conversation !== s.resolvedLocation?.search.conversation,
  })
  const switching = useDelayed(
    pending && !!current && (current !== target || changingHistory) && Object.hasOwn(pages, target),
  )
  const updating = useDelayed((pending && current === target) || fetching > 0)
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
