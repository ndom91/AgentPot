import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { newErrorId, withErrorId } from '../../lib/error-id'
import { refreshOperator } from '../../lib/operator-cache'
import type { Selection } from '../../lib/retention'
import type { Preview, RetentionReport } from '../../server/retention-report'
import type { reviewChange } from '../../server/retention-store'

export type Report = RetentionReport
export const num = (n: number) => n.toLocaleString('en-US')
export const count = (n: number, noun = 'event') => `${num(n)} ${noun}${n === 1 ? '' : 's'}`
export const clock = (iso: string, seconds = true) => iso.slice(11, seconds ? 19 : 16)
export const date = (iso: string, year = false) =>
  new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: year ? 'numeric' : undefined,
    timeZone: 'UTC',
  })
export const stamp = (iso: string, seconds = false) => `${date(iso)} ${clock(iso, seconds)} UTC`
export function size(bytes: number) {
  const power = Math.min(3, Math.max(0, Math.floor(Math.log(Math.max(1, bytes)) / Math.log(1024))))
  return `${(bytes / 1024 ** power).toLocaleString('en-US', { maximumSignificantDigits: power ? 3 : 4 })} ${['B', 'KiB', 'MiB', 'GiB'][power]}`
}
export function Bytes({ value }: { value: number }) {
  return <span title={`${num(value)} bytes`}>{size(value)}</span>
}
export const percent = (ratio: number) =>
  ratio > 0 && ratio < 0.001 ? 'under 0.1 %' : `${Number((ratio * 100).toFixed(1))} %`
export function Meter({ ratio, label }: { ratio: number; label: string }) {
  return (
    <div className="rt-meter">
      <meter className="sr-only" aria-label={label} value={Math.min(1, ratio)} aria-valuetext={percent(ratio)} />
      <span
        style={{
          width: `${ratio ? Math.max(0.4, Math.min(100, ratio * 100)) : 0}%`,
          background: ratio > 1 ? 'var(--warn)' : undefined,
        }}
      />
    </div>
  )
}

async function request(path: string, body?: object, signal?: AbortSignal) {
  let response: Response
  try {
    response = await fetch(`/api/retention${path}`, {
      method: body ? (path ? 'POST' : 'PUT') : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: JSON.stringify(body),
      signal,
    })
  } catch {
    if (!body) throw new Error('Check your connection and try again.')
    throw new Error(withErrorId('Check your connection and try again.', newErrorId()))
  }
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}))
    if (!body && !failure.id) throw new Error('Request failed.')
    throw new Error(withErrorId(failure.error ?? 'Request failed.', failure.id ?? newErrorId()))
  }
  return response
}
export const reportQuery = queryOptions({
  queryKey: ['retention'],
  queryFn: async ({ signal }): Promise<Report> => (await request('', undefined, signal)).json(),
  staleTime: 1000,
  retry: false,
})

export function useReport() {
  const client = useQueryClient()
  const query = useQuery({
    ...reportQuery,
    enabled: !import.meta.env.SSR,
    retryOnMount: false,
    refetchInterval: 15_000,
  })
  useEffect(() => {
    const source = new EventSource('/api/retention/status')
    source.onmessage = (event) => {
      const { compaction, check } = JSON.parse(event.data)
      const current = client.getQueryData<Report>(['retention'])
      if (current && (current.lastCleanup?.id !== check || current.compaction?.state !== compaction?.state))
        void client.invalidateQueries({ queryKey: ['retention'], exact: true }, { cancelRefetch: false })
    }
    return () => source.close()
  }, [client])
  return query
}

export function usePreview(selection: Selection, enabled: boolean, version: string, delay = 0) {
  const key = JSON.stringify(selection)
  const [ready, setReady] = useState('')
  useEffect(() => {
    if (!delay || !enabled) return
    const timeout = setTimeout(() => setReady(key), delay)
    return () => clearTimeout(timeout)
  }, [delay, enabled, key])
  return useQuery<Preview>({
    queryKey: ['retention-preview', selection, version],
    queryFn: async ({ signal }) => (await request('/preview', selection, signal)).json(),
    enabled: enabled && (!delay || key === ready),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
}

export function useAction<Path extends '' | '/delete' | '/cleanup' | '/compact'>(path: Path) {
  const router = useRouter()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (
      body: object,
    ): Promise<Path extends '' | '/delete' ? ReturnType<typeof reviewChange> : unknown> =>
      (await request(path, body)).json(),
    onSettled: async () => {
      router.clearCache()
      await Promise.all([
        refreshOperator(client, 'retention'),
        client.invalidateQueries({ queryKey: ['retention-preview'] }),
      ])
    },
    gcTime: 0,
  })
}
export function ExportSelection({
  selection,
  preview,
  dialog = false,
}: {
  selection: Selection
  preview: Preview
  dialog?: boolean
}) {
  const download = useMutation({
    mutationFn: async () => {
      const response = await request('/export', { selection, token: preview.token })
      const link = document.createElement('a')
      const file = await response.blob().catch(() => {
        throw new Error('Export interrupted. Check the current selection and try again.')
      })
      link.href = URL.createObjectURL(file)
      link.download = 'agentpot-events.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    },
  })
  return (
    <div className="rt-export">
      <button
        className={`button ${dialog ? 'button-ghost' : 'button-secondary'}`}
        type="button"
        disabled={download.isPending || !preview.deletes}
        onClick={() => download.mutate()}
      >
        {download.isPending
          ? 'Exporting…'
          : dialog
            ? 'everything' in selection
              ? 'Export all first'
              : `Export these ${num(preview.deletes)} first`
            : `Export these ${count(preview.deletes)}`}
      </button>
      {download.error && <p role="alert">{download.error.message}</p>}
    </div>
  )
}
