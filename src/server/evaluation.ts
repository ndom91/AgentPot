import { createServerFn } from '@tanstack/react-start'
import { reviewSchema } from '../lib/evaluation'
import { assertSameOrigin } from './session'

export const getExperiments = createServerFn({ method: 'GET' }).handler(async () => {
  const { requireOperator } = await import('./page.server')
  await requireOperator('/lures/experiments')
  const { listRuns } = await import('./evaluation-store')
  return { runs: listRuns() }
})

async function authorize() {
  await assertSameOrigin()
  const { readAuthState } = await import('./auth-guard.server')
  if (!(await readAuthState()).user) throw new Error('Unauthorized')
}

export const addReview = createServerFn({ method: 'POST' })
  .validator(reviewSchema)
  .handler(async ({ data }) => {
    await authorize()
    const { saveReview } = await import('./evaluation-store')
    return saveReview(data)
  })

export const runExperiments = createServerFn({ method: 'POST' }).handler(async () => {
  await authorize()
  const { runSuite } = await import('./experiment.server')
  return runSuite()
})
