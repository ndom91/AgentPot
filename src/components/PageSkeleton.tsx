import { useLocation } from '@tanstack/react-router'
import { rangeFor } from '../lib/overview'
import { EmptyGrid } from './overview/CaptureField'
import '../overview.css'
import '../retention.css'
import '../sessions.css'

const pages: Record<string, string> = {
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

export function PageSkeleton() {
  const path = useLocation({ select: (location) => location.pathname })
  const conversation = path.startsWith('/sessions/')
  const title = conversation ? 'Conversation' : (pages[path] ?? 'Lure')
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
