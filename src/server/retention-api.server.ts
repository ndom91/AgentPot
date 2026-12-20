import { z } from 'zod'
import { exportFilename } from '../lib/download'
import { newErrorId } from '../lib/error-id'
import { type Limits, limitError, limitFields } from '../lib/retention'
import { readAuthState } from './auth-guard.server'
import { compaction, requestCompaction } from './compaction'
import { database } from './database'
import { cleanupEvents, listenerStatus } from './events.mjs'
import { exportStream } from './export-stream'
import { exportSelected } from './requests'
import { preview, retentionReport } from './retention-report'
import { type Change, EventsChangedError, reviewChange, reviewSelection } from './retention-store'
import { assertSameOrigin } from './session'

const limits = z
  .custom<Limits>((v) => !!v && typeof v === 'object')
  .superRefine((data, ctx) => {
    for (const field of limitFields) {
      const message = limitError(field, data[field.key])
      if (message) ctx.addIssue({ code: 'custom', path: [field.key], message })
    }
  })
const token = z.string().regex(/^[0-9a-f]{64}$/)
const policy = z.strictObject({ limits, stripContent: z.boolean().optional() })
const before = z.strictObject({ before: z.iso.date() })
const all = z.strictObject({ everything: z.literal(true) })
const selection = z.union([policy, before, all])
const save = policy.extend({ captureMode: z.enum(['content', 'metadata']), token: token.optional() })
const remove = z.union([
  before.extend({ confirm: z.literal(true), token }),
  all.extend({ confirm: z.literal('delete everything'), token }),
])
function change(data: z.infer<typeof selection>): Change {
  if ('before' in data) return { kind: 'before', date: data.before }
  if ('everything' in data) return { kind: 'all' }
  return { kind: 'limits', limits: data.limits, stripContent: data.stripContent }
}
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
function json(data: unknown, status = 200) {
  return Response.json(data, { headers, status })
}
function problem(error: string, status: number, id = newErrorId()) {
  return json({ error, id }, status)
}

function streamStatus(signal: AbortSignal) {
  const encoder = new TextEncoder()
  const db = database()
  const check = db.prepare('SELECT max(id) AS id FROM retention_checks')
  let stop: () => void
  const body = new ReadableStream({
    start(controller) {
      let previous = ''
      let ticks = 0
      const timer = setInterval(() => {
        try {
          const value = JSON.stringify({ compaction: compaction(db), check: check.get()?.id })
          if (value !== previous) controller.enqueue(encoder.encode(`data: ${value}\n\n`))
          previous = value
          if (++ticks === 120) {
            stop()
            controller.close()
          }
        } catch (error) {
          stop()
          controller.error(error)
        }
      }, 500)
      stop = () => {
        clearInterval(timer)
        signal.removeEventListener('abort', stop)
      }
      signal.addEventListener('abort', stop, { once: true })
      controller.enqueue(encoder.encode('retry: 1000\n\n'))
    },
    cancel() {
      stop()
    },
  })
  return new Response(body, { headers: { ...headers, 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' } })
}

export async function retentionApi(request: Request) {
  try {
    const { user } = await readAuthState()
    if (!user) return problem('Sign in to manage retention.', 401)
    const actor = user.username ?? user.name
    const route = `${request.method} ${new URL(request.url).pathname}`
    if (route === 'GET /api/retention') return json(retentionReport(database()))
    if (route === 'GET /api/retention/status') return streamStatus(request.signal)
    try {
      await assertSameOrigin()
    } catch {
      return problem('Cross-origin request rejected.', 403)
    }
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return problem('Expected JSON.', 415)
    const db = database()
    if (route === 'POST /api/retention/compact') {
      if (!listenerStatus(process.env.AGENTPOT_INSTANCE ?? '')?.fresh) return problem('The decoy is unavailable.', 409)
      const job = requestCompaction(db)
      return job ? json(job, 202) : problem('Compaction already running.', 409)
    }
    if (route === 'POST /api/retention/cleanup') return json(cleanupEvents('manual', actor))
    const body = await request.json()
    if (route === 'POST /api/retention/preview') {
      const target = body && Object.hasOwn(body, 'limits') ? policy.parse(body) : selection.parse(body)
      return json(preview(db, change(target)))
    }
    if (route === 'POST /api/retention/export') {
      const data = z.strictObject({ selection, token }).parse(body)
      const current = reviewSelection(db, change(data.selection))
      if (current.token !== data.token) throw new EventsChangedError('Events changed. Review again before exporting.')
      const stream = exportStream(exportSelected(current.selection.ids), true, request.signal)
      if (!stream) return problem('Too many active exports. Try again shortly.', 429)
      return new Response(stream, {
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          'Content-Disposition': `attachment; filename="${exportFilename('agentpot-events', 'json')}"`,
        },
      })
    }
    if (route === 'POST /api/retention/delete') {
      const data = remove.parse(body)
      return json(reviewChange(db, change(data), data.token, actor))
    }
    if (route === 'PUT /api/retention') {
      const data = save.parse(body)
      if (data.stripContent && data.captureMode !== 'metadata')
        return problem('Choose metadata only to strip content.', 400)
      const update: Change = {
        kind: 'limits',
        limits: data.limits,
        captureMode: data.captureMode,
        stripContent: data.stripContent,
      }
      return json(reviewChange(db, update, data.token ?? null, actor))
    }
    return problem('Not found', 404)
  } catch (error) {
    if (error instanceof EventsChangedError) return problem(error.message, 409)
    if (error instanceof z.ZodError) return problem(error.issues[0].message, 400)
    if (error instanceof SyntaxError) return problem('Invalid JSON.', 400)
    const id = newErrorId()
    console.error(id, error)
    return problem('Could not complete the retention request.', 500, id)
  }
}
