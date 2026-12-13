import { once } from 'node:events'
import { setTimeout as delay, setImmediate as yieldToRequests } from 'node:timers/promises'
import { Worker } from 'node:worker_threads'
import { newErrorId } from '../lib/error-id.ts'
import { purgeInterval } from '../lib/listener.ts'
import { pauseWrites, resumeWrites, writesPaused } from './capture-queue.ts'
import { compaction, publish } from './compaction.ts'
import { database } from './database.ts'
import { cleanupEvents } from './events.mjs'
import { diskSizes } from './retention-store.ts'

async function vacuum(path) {
  const worker = new Worker(new URL('./compact-worker.mjs', import.meta.url), { workerData: path })
  const [code] = await once(worker, 'exit')
  if (code) throw new Error(`VACUUM exited with ${code}`)
}

export async function runCompaction(work = vacuum) {
  const db = database()
  const job = compaction(db)
  if (job?.state !== 'pending' || !publish(db, { ...job, state: 'running' })) return
  pauseWrites()
  let outcome
  try {
    await work(db.location())
    outcome = { state: 'finished', at: new Date().toISOString(), after: diskSizes(db) }
  } catch (error) {
    const errorId = newErrorId()
    console.error(errorId, error)
    outcome = { state: 'failed', errorId }
  }
  // A transient write lock during drain must not discard the queue or
  // let newer requests jump ahead of its conversation updates.
  while (writesPaused()) {
    try {
      resumeWrites((dropped) => publish(db, { ...job, ...outcome, dropped }))
      if (writesPaused()) await yieldToRequests()
    } catch (error) {
      console.error('Retrying capture queue drain', error)
      await delay(500)
    }
  }
}

export function startMaintenance(reportError) {
  const db = database()
  const interrupted = compaction(db)
  if (interrupted?.state === 'running')
    publish(db, { ...interrupted, state: 'failed', errorId: newErrorId(), dropped: 0 })
  cleanupEvents('startup')
  let hourly
  function schedule() {
    hourly = setTimeout(runHourly, purgeInterval - (Date.now() % purgeInterval))
    hourly.unref()
  }
  function runHourly() {
    if (writesPaused()) {
      hourly = setTimeout(runHourly, 500)
      hourly.unref()
      return
    }
    try {
      cleanupEvents('hourly')
      db.exec('PRAGMA optimize')
    } catch {
      reportError('Event retention cleanup failed')
    }
    schedule()
  }
  schedule()
  const pending = db.prepare("SELECT 1 FROM compaction WHERE state='pending'")
  const jobs = setInterval(() => {
    try {
      if (!writesPaused() && pending.get()) void runCompaction().catch(() => reportError('Compaction failed'))
    } catch {
      reportError('Could not check compaction status')
    }
  }, 250)
  jobs.unref()
  return () => {
    clearTimeout(hourly)
    clearInterval(jobs)
  }
}
