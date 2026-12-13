import { queryOptions, useMutation, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, Link, notFound, useRouter } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { ConversationBody } from '../components/Conversation'
import { ConfirmDialog, ExportDialog } from '../components/Dialogs'
import { ListError, ListRouteError } from '../components/ListError'
import { Removed } from '../components/NotFound'
import { RequestPane } from '../components/RequestPane'
import { TextLink } from '../components/TextLink'
import { refreshOperator } from '../lib/operator-cache'
import type { Conversation } from '../server/conversation-detail'
import '../conversation.css'
import '../requests.css'

const key = z.string().min(1).max(128)
const page = z.int().min(1).max(10000).optional().catch(undefined)
const search = z.object({ q: z.string().max(128).optional().catch(undefined), page, requests: page })
const read = createServerFn({ method: 'GET' })
  .validator(search.extend({ id: key }))
  .handler(async ({ data }) => {
    const { requireOperator } = await import('../server/page.server')
    await requireOperator(`/sessions/${encodeURIComponent(data.id)}`)
    const completion = /^openai-(\d+)$/.exec(data.id)
    if (completion) {
      const { queryRequestDetail } = await import('../server/requests')
      return queryRequestDetail({ event: Number(completion[1]), lure: 'openai', window: 'all' })
    }
    const { getConversation } = await import('../server/conversation-detail')
    return getConversation(data.id, data.q, Date.now(), data.requests)
  })
const remove = createServerFn({ method: 'POST' })
  .validator(z.object({ id: key, revision: z.string().length(64) }))
  .handler(async ({ data }) => {
    const { assertSameOrigin } = await import('../server/session')
    await assertSameOrigin()
    const { requireOperator } = await import('../server/page.server')
    const user = await requireOperator('/sessions')
    const { deleteConversation } = await import('../server/conversation-detail')
    return deleteConversation(data.id, data.revision, user.username ?? user.name)
  })
function history(id: string, { q, requests }: z.infer<typeof search>) {
  return queryOptions({
    queryKey: ['history', id, q, requests],
    queryFn: ({ signal }) => read({ data: { id, q, requests }, signal }),
    gcTime: typeof window === 'undefined' ? Infinity : 0,
    staleTime: 5000,
    refetchInterval: (query) =>
      query.state.data && 'state' in query.state.data && query.state.data.state === 'Active' ? 10000 : false,
  })
}
export const Route = createFileRoute('/_operator/sessions_/$id')({
  head: () => ({ meta: [{ title: 'Conversation · AgentPot' }] }),
  validateSearch: search,
  loaderDeps: ({ search }) => search,
  gcTime: 0,
  loader: async ({ params, deps, context }) => {
    // A missing session is a real 404 (status and page), not an empty state inside a 200.
    if (params.id.length > 128) throw notFound()
    const conversation = await context.queryClient.fetchQuery(history(params.id, deps))
    if (!conversation) throw notFound()
  },
  component: Session,
  errorComponent: ListRouteError,
  notFoundComponent: MissingSession,
})
function MissingSession() {
  return <Removed entity="Session" id={Route.useParams().id} />
}
function Session() {
  const { id } = Route.useParams()
  const navigate = Route.useNavigate()
  const filters = Route.useSearch()
  const { data, error, refetch } = useSuspenseQuery(history(id, filters))
  if (error) return <ListError things="session" error={error} retry={() => void refetch()} />
  if (!data) return <MissingSession />
  if ('events' in data)
    return (
      <article className="conversation">
        <header className="conversation-head">
          <h1>
            <TextLink to="/">Overview</TextLink> / OpenAI session
          </h1>
        </header>
        <div className="request-pane">
          <RequestPane row={data} close={() => void navigate({ to: '/' })} />
        </div>
      </article>
    )
  return (
    <article className="conversation" key={id}>
      <Head data={data} />
      <ConversationBody data={data} filters={filters} actions={<Actions data={data} />} />
    </article>
  )
}

function Head({ data }: { data: Conversation }) {
  const { id, state, position } = data
  const filters = Route.useSearch()
  const navigate = Route.useNavigate()
  const [copy, setCopy] = useState('Copy ID')
  useEffect(() => {
    if (copy === 'Copy ID') return
    const timer = setTimeout(() => setCopy('Copy ID'), 2000)
    return () => clearTimeout(timer)
  }, [copy])
  function move(delta: number) {
    const target = delta < 0 ? position?.previous : position?.next
    if (!position || !target) return
    const page = Math.ceil((position.position + delta) / 50)
    void navigate({ to: '/sessions/$id', params: { id: target }, search: { q: filters.q, page } })
  }
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.repeat ||
        document.querySelector('dialog[open]')
      )
        return
      if (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable]')) return
      if (e.key === '[' || e.key === ']') {
        e.preventDefault()
        move(e.key === '[' ? -1 : 1)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })
  return (
    <header className="conversation-head">
      <div>
        <h1>
          <TextLink to="/sessions" search={{ q: filters.q, page: filters.page }}>
            Sessions
          </TextLink>{' '}
          <span>/</span> <bdi title={id}>{id.slice(0, 8)}</bdi>
        </h1>
        <button
          className="button button-ghost"
          type="button"
          aria-live="polite"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(id)
              setCopy('Copied')
            } catch {
              setCopy('Copy failed')
            }
          }}
        >
          {copy}
        </button>
        <span className="session-state">{state}</span>
      </div>
      <div>
        {position && (
          <small>
            {position.position} of {position.total}
          </small>
        )}
        {([-1, 1] as const).map((delta) => (
          <button
            type="button"
            className="button button-ghost step-session"
            key={delta}
            aria-label={delta < 0 ? 'Previous session' : 'Next session'}
            aria-keyshortcuts={delta < 0 ? '[' : ']'}
            disabled={!(delta < 0 ? position?.previous : position?.next)}
            onClick={() => move(delta)}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d={delta < 0 ? 'M10 3L5 8l5 5' : 'M6 3l5 5-5 5'}
                stroke="currentColor"
                fill="none"
                strokeWidth="1.5"
              />
            </svg>
          </button>
        ))}
        <ExportDialog count={data.eventCount} params={{ conversation: data.key }} />
      </div>
    </header>
  )
}

function Actions({ data }: { data: Conversation }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const router = useRouter()
  const { page, q } = Route.useSearch()
  const [review, setReview] = useState(data)
  const deletion = useMutation({
    gcTime: 0,
    retry: false,
    mutationFn: () => remove({ data: { id: review.key, revision: review.revision } }),
    onSuccess: async (deleted) => {
      if (!deleted) return
      dialog.current?.close()
      router.clearCache()
      await refreshOperator(router.options.context.queryClient, 'retention')
      await router.navigate({ to: '/sessions', search: { page, q }, replace: true })
    },
  })
  return (
    <div className="conversation-actions">
      <Link
        className="button button-secondary"
        to="/lures/experiments"
        search={
          data.reviewEvents.length === 1
            ? { event: data.reviewEvents[0] }
            : { events: data.reviewEvents.slice(0, 100).join(',') }
        }
        preload={false}
      >
        Review in Experiments
      </Link>
      {data.messages > 100 && <p className="caption">The review starts with the first 100 requests.</p>}
      <button
        className="button button-danger"
        type="button"
        disabled={deletion.isPending}
        onClick={() => {
          deletion.reset()
          setReview(data)
          dialog.current?.showModal()
        }}
      >
        Delete conversation…
      </button>
      <ConfirmDialog
        ref={dialog}
        aria-labelledby="remove-conversation"
        onCancel={(e) => {
          if (deletion.isPending) e.preventDefault()
        }}
      >
        <h2 id="remove-conversation">Delete conversation?</h2>
        <p>
          This removes {review.lure === 'agent' ? `${review.turns.length} turns` : `${review.messages} requests`},{' '}
          {review.eventCount} recorded events, their evidence and {review.runs.length} linked experiment runs for all
          operators. This cannot be undone.
        </p>
        {deletion.data === false && <p role="alert">This conversation changed. Reload and review it again.</p>}
        {deletion.isError && <p role="alert">Could not verify deletion. Reload to check the session.</p>}
        <div className="dialog-actions">
          <button
            type="button"
            className="button button-secondary"
            disabled={deletion.isPending}
            onClick={() => dialog.current?.close()}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button button-danger"
            disabled={!deletion.isIdle}
            onClick={() => deletion.mutate()}
          >
            {deletion.isPending ? 'Deleting…' : 'Delete conversation'}
          </button>
        </div>
      </ConfirmDialog>
    </div>
  )
}
