import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

const report = z.object({
  id: z.string().regex(/^err_[0-9a-f]{6}$/),
  path: z.string().max(200),
  name: z.string().max(100),
  message: z.string().max(1000),
  frames: z.array(z.string().max(300)).max(3),
})

// Bounds how much a misbehaving page can write to the server log.
const WINDOW = 60_000
const PER_WINDOW = 20
let budget = { reset: 0, count: 0 }

/** Logs an error that only happened in the browser, so its ID still appears in the server log. */
export const reportConsoleError = createServerFn({ method: 'POST' })
  .validator(report)
  .handler(async ({ data }) => {
    const { assertSameOrigin } = await import('./session')
    await assertSameOrigin()
    const { readAuthState } = await import('./auth-guard.server')
    if (!(await readAuthState()).user) return { logged: false }
    const now = Date.now()
    if (now > budget.reset) budget = { reset: now + WINDOW, count: 0 }
    if (++budget.count > PER_WINDOW) return { logged: false }
    const { logConsoleError } = await import('./console-error')
    const error = { name: data.name, message: data.message, frames: data.frames, source: 'browser' }
    logConsoleError(data.id, { method: 'GET', path: data.path }, error)
    return { logged: true }
  })
