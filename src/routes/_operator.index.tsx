import { queryOptions, useQuery } from '@tanstack/react-query'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { ListError } from '../components/ListError'
import { Dashboard } from '../components/overview/Dashboard'
import { PageSkeleton } from '../components/PageSkeleton'
import { ListenerContext } from '../components/SidebarStatus'
import { normalizeEventSearch } from '../lib/event-search'
import { loadPage } from '../lib/operator-cache'
import { decoyState, type OverviewData, overviewHour, overviewWindow, type Period } from '../lib/overview'
import '../overview.css'

export const Route = createFileRoute('/_operator/')({
  pendingComponent: PageSkeleton,
  head: () => ({ meta: [{ title: 'Overview · AgentPot' }] }),
  validateSearch: (search): { window?: Period; h?: string } => ({
    h: overviewHour.safeParse(search.h).data,
    window:
      overviewWindow.safeParse(search.window).data ??
      (search.days === 1 ? '24h' : search.days === 30 ? '30d' : undefined),
  }),
  beforeLoad: ({ location }) => {
    const legacy = normalizeEventSearch(location.search)
    if (legacy.event || legacy.lure || legacy.after || legacy.before)
      throw redirect({ to: '/events', search: legacy, replace: true })
  },
  preloadStaleTime: 0,
  loaderDeps: ({ search }) => ({ period: search.window ?? '7d' }),
  loader: {
    staleReloadMode: 'blocking',
    handler: async ({ context, deps, cause }) => {
      if (!import.meta.env.SSR && cause !== 'preload') await loadPage(context.queryClient, overviewQuery(deps.period))
    },
  },
  component: Overview,
})

function overviewQuery(period: Period) {
  return queryOptions({
    queryKey: ['overview', period],
    staleTime: 1000,
    queryFn: async ({ signal }): Promise<OverviewData> => {
      const response = await fetch(`/api/overview?window=${period}`, { signal })
      const body = await response.json()
      if (!response.ok) throw new Error(body.id ?? 'Overview unavailable')
      return body
    },
  })
}

function Overview() {
  const { window: period = '7d', h } = Route.useSearch()
  const navigate = Route.useNavigate()
  const select = useCallback(
    (h?: string) => {
      void navigate({ search: (prev) => ({ ...prev, h }), replace: true, resetScroll: false })
    },
    [navigate],
  )
  const listener = useContext(ListenerContext)
  const query = useQuery({
    ...overviewQuery(period),
    enabled: !import.meta.env.SSR,
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const [now, setNow] = useState(() => listener?.now ?? Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const data = useMemo(() => {
    if (!query.data || !listener || listener.now < Date.parse(query.data.range.until)) return query.data
    return { ...query.data, decoy: decoyState(listener.decoy), base: listener.base }
  }, [query.data, listener])
  if (query.isLoadingError)
    return <ListError things="overview" error={query.error} retry={() => void query.refetch()} />
  return (
    <Dashboard
      refreshError={query.error}
      data={data}
      now={now}
      checked={Math.max(listener?.now ?? 0, query.dataUpdatedAt)}
      retry={() => void query.refetch()}
      period={period}
      h={h}
      select={select}
      change={(window) => void navigate({ search: { window }, resetScroll: false })}
    />
  )
}
