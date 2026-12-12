import { createServerFn } from '@tanstack/react-start'
import { reviewSchema } from '../lib/evaluation'
import { assertSameOrigin } from './session'

export const getEvaluations = createServerFn({ method: 'GET' }).handler(async () => {
  const { operatorPage } = await import('./page.server')
  const layout = await operatorPage('/evaluation')
  const { listRuns } = await import('./evaluation-store')
  return { layout, runs: listRuns() }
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
