import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { configSchema, personaSchema, problems } from '../lib/lure-config'
import { assertSameOrigin } from './session'

async function authorize() {
  await assertSameOrigin()
  const { requireOperator } = await import('./page.server')
  await requireOperator('/lures')
}
export const getRegistry = createServerFn({ method: 'GET' }).handler(async () => {
  const { requireOperator, listenerSnapshot } = await import('./page.server')
  await requireOperator('/lures')
  const { database } = await import('./database')
  const { readLures, readPersonas } = await import('./lure-store')
  const { activity } = await import('./lure-activity')
  const { publicHosts } = await import('./deployment')
  try {
    const db = database()
    const { now, decoy } = listenerSnapshot()
    const hosts = process.env.AGENTPOT_CONTAINER === '1' ? publicHosts() : null
    const local = `http://${decoy?.address ?? `[::1]:${process.env.AGENTPOT_DECOY_PORT || 8081}`}`
    const lures = readLures(db)
    const stats = Object.fromEntries(lures.map((l) => [l.id, activity(db, l.id, now)]))
    return {
      lures,
      personas: readPersonas(db),
      stats,
      now,
      live: !!decoy?.fresh,
      base: {
        openai: hosts ? `https://${hosts.openai}` : local,
        mcp: hosts ? `https://${hosts.mcp}` : local,
        http: hosts ? (hosts.http ? `https://${hosts.http}` : null) : local,
      },
    }
  } catch (error) {
    const id = `err_${crypto.randomUUID().slice(0, 8)}`
    console.error(id, error)
    throw new Error(`Could not read the configuration database. ${id}`)
  }
})
export const updateRegistry = createServerFn({ method: 'POST' })
  .validator(
    z.discriminatedUnion('action', [
      z.object({ action: z.literal('save'), draft: configSchema }),
      z.object({ action: z.literal('delete'), id: z.string(), version: z.int(), name: z.string() }),
      z.object({ action: z.literal('persona'), persona: personaSchema }),
    ]),
  )
  .handler(async ({ data }) => {
    await authorize()
    const { writeTransaction } = await import('./database')
    const { saveLure, removeLure, createPersona } = await import('./lure-store')
    return writeTransaction((db) => {
      if (data.action === 'save') return { saved: saveLure(db, data.draft) }
      if (data.action === 'persona') return { persona: createPersona(db, data.persona) }
      removeLure(db, data.id, data.version, data.name)
      return { deleted: true }
    })
  })
export const sandbox = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      draft: configSchema,
      session: z.string().regex(/^test_[\da-f-]{8,36}$/),
      index: z.int().nonnegative(),
      request: z.string().max(65536),
    }),
  )
  .handler(async ({ data }) => {
    await authorize()
    const { draft, session, index, request } = data
    const error = Object.values(problems(draft, []))[0]
    if (error) throw new Error(error)
    const { testDraft } = await import('./lure-handler')
    return testDraft(draft, session, index, request)
  })
