import { useQuery } from '@tanstack/react-query'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { ListError } from '../components/ListError'
import { Dashboard } from '../components/overview/Dashboard'
import { ListenerContext } from '../components/SidebarStatus'
import { normalizeEventSearch } from '../lib/event-search'
import { decoyState, type OverviewData, overviewHour, overviewWindow, type Period } from '../lib/overview'
import '../overview.css'

export const Route = createFileRoute('/_operator/')({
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
  component: Overview,
})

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
    queryKey: ['overview', period],
    enabled: !import.meta.env.SSR,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }): Promise<OverviewData> => {
      const response = await fetch(`/api/overview?window=${period}`, { signal })
      const body = await response.json()
      if (!response.ok) throw new Error(body.id ?? 'Overview unavailable')
      return body
    },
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
  if (query.error) return <ListError things="overview" error={query.error} retry={() => void query.refetch()} />
  return (
    <Dashboard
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
