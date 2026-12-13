import { Link } from '@tanstack/react-router'
import { X } from 'lucide-react'
import { activeFilters, allRequests, type RequestSearch, windows } from '../lib/requests'
import { EmptyState } from './EmptyState'
import { count } from './retention/shared'

export function FilteredEvents({
  filters,
  relaxed,
  inWindow,
  change,
}: {
  filters: RequestSearch
  relaxed: { filter: string; count: number }[]
  inWindow: number
  change: (search: RequestSearch) => void
}) {
  const chips = activeFilters(filters)
  const totals = new Map(relaxed.map((r) => [r.filter, r.count]))
  const best = chips
    .map((c) => ({ ...c, count: totals.get(c.filter) ?? 0 }))
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count)[0]
  const total = totals.get('all') ?? 0
  const window =
    filters.window === 'all' ? 'the retention window' : `the ${windows[filters.window ?? '24h'].toLowerCase()}`
  const criteria =
    chips.length === 1 ? 'this filter' : chips.length === 2 ? 'both filters' : `all ${chips.length} filters`
  const lead = inWindow
    ? `${count(inWindow)} in ${window}, none matching ${criteria}.`
    : `${count(total)} retained, none in ${window}.`
  return (
    <EmptyState
      kind="filtered"
      title="No events match these filters"
      lead={lead}
      secondaryActions={
        <>
          {best && (
            <Link className="button button-secondary" to="/events" search={best.search}>
              <span>
                Remove “<bdi>{best.label}</bdi>” · {count(best.count)}
              </span>
            </Link>
          )}
          {total > 0 && (
            <Link className="button button-ghost" to="/events" search={allRequests}>
              Clear all filters · {count(total)}
            </Link>
          )}
        </>
      }
    >
      <FilterChips chips={chips} change={change} />
    </EmptyState>
  )
}

export function FilterChips({
  chips,
  change,
}: {
  chips: ReturnType<typeof activeFilters>
  change: (search: RequestSearch) => void
}) {
  return (
    <div className="empty-chips">
      {chips.map((c) => (
        <button
          type="button"
          aria-label={`Remove filter: ${c.label}`}
          title={c.label}
          key={c.filter}
          onClick={() => change(c.search)}
        >
          <bdi>{c.label}</bdi>
          <X size={12} aria-hidden="true" />
        </button>
      ))}
    </div>
  )
}
