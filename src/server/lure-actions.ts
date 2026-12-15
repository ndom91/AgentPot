import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { decoyId, decoySchema } from '../lib/decoys'
import { configSchema, personaSchema, problems } from '../lib/lure-config'
import { assertSameOrigin } from './session'

async function authorize() {
  await assertSameOrigin()
  const { requireOperator } = await import('./page.server')
  await requireOperator('/lures')
}
export const getRegistry = createServerFn({ method: 'GET' })
  .validator(z.object({ activity: z.boolean() }))
  .handler(async ({ data }) => {
    const { requireOperator, listenerSnapshot } = await import('./page.server')
    await requireOperator('/lures')
    const { database, readTransaction } = await import('./database')
    const { readLures, readPersonas } = await import('./lure-store')
    const { readDecoys } = await import('./decoy-store')
    const activity = data.activity ? (await import('./lure-activity')).activity : undefined
    const db = database()
    const { now, decoy, base } = listenerSnapshot()
    return readTransaction(db, () => {
      const lures = readLures(db)
      const stats = activity ? Object.fromEntries(lures.map((l) => [l.id, activity(db, l.id, now)])) : {}
      return {
        lures,
        personas: readPersonas(db),
        decoys: readDecoys(db),
        stats,
        now,
        live: !!decoy?.fresh,
        base,
      }
    })
  })
export const updateRegistry = createServerFn({ method: 'POST' })
  .validator(
    z.discriminatedUnion('action', [
      z.object({ action: z.literal('save'), draft: configSchema }),
      z.object({ action: z.literal('delete'), id: z.string(), version: z.int(), name: z.string() }),
      z.object({ action: z.literal('persona'), persona: personaSchema }),
      z.object({ action: z.literal('saveDecoy'), draft: decoySchema }),
      z.object({ action: z.literal('deleteDecoy'), id: decoyId, version: z.int() }),
    ]),
  )
  .handler(async ({ data }) => {
    await authorize()
    const { writeTransaction } = await import('./database')
    const { saveLure, removeLure, createPersona } = await import('./lure-store')
    const { saveDecoy, removeDecoy } = await import('./decoy-store')
    return writeTransaction((db) => {
      if (data.action === 'save') return { saved: saveLure(db, data.draft) }
      if (data.action === 'persona') return { persona: createPersona(db, data.persona) }
      if (data.action === 'saveDecoy') return { decoy: saveDecoy(db, data.draft) }
      if (data.action === 'deleteDecoy') {
        removeDecoy(db, data.id, data.version)
        return { deletedDecoy: true }
      }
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
      operation: z
        .enum([
          'discovery',
          'models',
          'model',
          'chat_completion',
          'completion',
          'embeddings',
          'artifact',
          'manifest',
          'report',
        ])
        .optional(),
    }),
  )
  .handler(async ({ data }) => {
    await authorize()
    const { draft, session, index, request } = data
    const error = Object.values(problems(draft, []))[0]
    if (error) throw new Error(error)
    const { testDraft } = await import('./lure-handler')
    const { database } = await import('./database')
    const { readDecoys } = await import('./decoy-store')
    const { attachDecoys } = await import('./decoy-content')
    return testDraft(
      draft,
      session,
      index,
      request,
      data.operation,
      attachDecoys(draft, new Map(readDecoys(database()).map((item) => [item.id, item]))),
    )
  })
