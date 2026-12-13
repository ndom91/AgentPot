import { createFileRoute, useBlocker } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { ExportDialog } from '../components/Dialogs'
import { ListError } from '../components/ListError'
import { Modal } from '../components/lures/Common'
import { RetentionSkeleton } from '../components/PageSkeleton'
import { Capture } from '../components/retention/Capture'
import { DeleteNow, Saved } from '../components/retention/Delete'
import { LimitSettings, UsageStrip, type Values } from '../components/retention/Limits'
import { compacting, Rail } from '../components/retention/Rail'
import {
  count,
  num,
  type Report,
  reportQuery,
  stamp,
  useAction,
  usePreview,
  useReport,
} from '../components/retention/shared'
import { loadPage } from '../lib/operator-cache'
import { type CaptureMode, limitError, limitFields } from '../lib/retention'

export const Route = createFileRoute('/_operator/retention')({
  pendingComponent: RetentionSkeleton,
  head: () => ({ meta: [{ title: 'Retention · AgentPot' }] }),
  gcTime: 0,
  preloadStaleTime: 0,
  loader: {
    staleReloadMode: 'blocking',
    handler: async ({ context, cause }) => {
      if (!import.meta.env.SSR && cause === 'enter') await loadPage(context.queryClient, reportQuery)
    },
  },
  component: Retention,
})

function Retention() {
  const query = useReport()
  if (!query.data && !query.error) return <RetentionSkeleton />
  return (
    <div className="retention">
      <header className="toolbar">
        <div>
          <h1>Retention</h1>
          {query.data && (
            <span className="toolbar-count">
              {count(query.data.usage.events)} stored
              {query.data.usage.oldest && ` · oldest from ${stamp(query.data.usage.oldest)}`}
            </span>
          )}
        </div>
        {query.data && (
          <ExportDialog
            allEvents
            count={query.data.usage.events}
            params={{ window: 'all', through: query.data.usage.latest }}
          />
        )}
      </header>
      {query.error && <ListError things="retention" error={query.error} retry={() => void query.refetch()} />}
      {query.data && (
        <>
          <UsageStrip data={query.data} />
          <Settings data={query.data} />
        </>
      )}
    </div>
  )
}

type Draft = { values: Values; mode: CaptureMode; strip: boolean; revision: number }
function initial(data: Report): Draft {
  const { days, maxEvents, maxMiB } = data.limits
  return {
    values: { days: String(days), maxEvents: String(maxEvents), maxMiB: String(maxMiB) },
    mode: data.captureMode,
    strip: false,
    revision: data.usage.revision,
  }
}

function Settings({ data }: { data: Report }) {
  const [draft, setDraft] = useState<Draft>()
  const [saved, notice] = useState<{ at: string; removed: number; stripped: number }>()
  const save = useAction('')
  const { values, mode, strip, revision } = draft ?? initial(data)
  const limits = { days: Number(values.days), maxEvents: Number(values.maxEvents), maxMiB: Number(values.maxMiB) }
  const issues = limitFields.filter((f) => limitError(f, limits[f.key]))
  const changes = limitFields
    .filter((f) => limits[f.key] !== data.limits[f.key])
    .map((f) => `${f.label.toLowerCase()} ${num(data.limits[f.key])} → ${num(limits[f.key])}`)
  if (mode !== data.captureMode) changes.push('capture mode')
  if (strip) changes.push('delete stored content')
  const dirty = changes.length > 0
  const selection = { limits, stripContent: strip }
  const version = [data.usage.latest, data.usage.events, data.usage.runs, data.usage.revision].join(':')
  const preview = usePreview(selection, dirty && !issues.length && revision === data.usage.revision, version, 300)
  const p = preview.data
  const stale = revision !== data.usage.revision || (!!p && p.revision !== revision)
  const effects = []
  if (p?.deletes) effects.push(`deletes ${count(p.deletes)}`)
  if (p?.runs) effects.push(`deletes ${count(p.runs, 'run')}`)
  if (p?.stripped) effects.push(`clears content from ${count(p.stripped)}`)
  const destructive = effects.length > 0
  function saveLabel() {
    if (save.isPending) return 'Saving…'
    if (p?.deletes) return `Save and delete ${count(p.deletes)}`
    if (p?.runs) return `Save and delete ${count(p.runs, 'run')}`
    if (p?.stripped) return 'Save and delete content'
    return 'Save changes'
  }
  const disabled = save.isPending || compacting(data)
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => dirty && current.pathname !== next.pathname,
    enableBeforeUnload: dirty,
    withResolver: true,
  })
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => notice(undefined), 8000)
    return () => clearTimeout(timer)
  }, [saved])
  function edit(next?: Partial<Draft>) {
    notice(undefined)
    save.reset()
    setDraft(next ? { values, mode, strip, revision, ...next } : undefined)
  }
  function submit() {
    if (!p || stale || issues.length || disabled) return
    save.mutate(
      { ...selection, captureMode: mode, token: p.token },
      {
        onSuccess: (result) => {
          setDraft(undefined)
          if (result.check)
            notice({ at: result.check.timestamp, removed: result.removed, stripped: result.purge?.stripped ?? 0 })
        },
      },
    )
  }
  return (
    <div className="rt-layout">
      <div className="rt-settings">
        <fieldset disabled={save.isPending}>
          <LimitSettings
            values={values}
            selection={selection}
            data={data}
            edit={(key, value) => edit({ values: { ...values, [key]: value } })}
            preview={p}
          />
          <Capture
            data={data}
            mode={mode}
            strip={strip}
            set={(mode, strip) => edit({ mode, strip })}
            stripped={p?.stripped}
          />
          <DeleteNow data={data} version={version} disabled={disabled} />
        </fieldset>
        {!dirty && !saved && (
          <footer>
            {data.savedAt
              ? `Limits saved ${stamp(data.savedAt)}${data.savedBy ? ` by ${data.savedBy}` : ''}.`
              : 'Default limits.'}
          </footer>
        )}
      </div>
      <Rail data={data} />
      {dirty ? (
        <div className="rt-save" role="status">
          {save.error && <p role="alert">{save.error.message}</p>}
          {stale && !save.isPending && (
            <p role="alert">Settings changed elsewhere. Discard these edits to load the new settings.</p>
          )}
          {preview.error && (
            <p role="alert">
              {preview.error.message}{' '}
              <button type="button" onClick={() => void preview.refetch()}>
                Try again
              </button>
            </p>
          )}
          <div className="rt-grow">
            {issues.length ? (
              <strong className="rt-dot rt-warn">
                {count(issues.length, 'problem')} ·{' '}
                <button type="button" onClick={() => document.getElementById(`rt-${issues[0].key}`)?.focus()}>
                  Go to the first one
                </button>
              </strong>
            ) : (
              <>
                <strong className="rt-dot" data-danger={destructive}>
                  {count(changes.length, 'unsaved change')}
                </strong>
                <span>
                  {[...changes, ...effects].join(' · ')}
                  {!p && !preview.error && !stale && ' · checking impact…'}
                </span>
              </>
            )}
          </div>
          <button className="button button-ghost" disabled={save.isPending} type="button" onClick={() => edit()}>
            Discard
          </button>
          <button
            className={`button ${destructive ? 'rt-danger' : 'rt-primary'}`}
            type="button"
            onClick={submit}
            disabled={disabled || !!issues.length || !p || preview.isFetching || preview.isError || stale}
          >
            {saveLabel()}
          </button>
        </div>
      ) : (
        saved && <Saved {...saved} />
      )}
      {blocker.status === 'blocked' && (
        <Modal alert title="Leave without saving?" close={blocker.reset}>
          <footer className="dialog-actions">
            <button type="button" onClick={(event) => event.currentTarget.closest('dialog')?.close()}>
              Stay
            </button>
            <button type="button" className="button button-secondary" onClick={blocker.proceed}>
              Discard and leave
            </button>
          </footer>
        </Modal>
      )}
    </div>
  )
}
