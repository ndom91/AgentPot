import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Run } from '../lib/evaluation'
import { database, readTransaction } from './database'
import { readDecoys } from './decoy-store'
import { saveSuite } from './evaluation-store'
import { readLures } from './lure-store'

let running = false

export async function runSuite() {
  if (running) return null
  running = true
  try {
    const db = database()
    const { enabled, decoys } = readTransaction(db, () => {
      const enabled = readLures(db).filter((l) => l.enabled)
      const used = new Set(
        enabled.flatMap(({ config }) => ['decoyId', 'canaryId'].map((key) => Reflect.get(config, key))),
      )
      return { enabled, decoys: readDecoys(db).filter((item) => used.has(item.id)) }
    })
    if (!enabled.length) return { ids: [], failed: 0, suite: undefined }
    const execution = promisify(execFile)(process.execPath, ['src/server/experiment.mjs'], {
      env: { AGENTPOT_COMMIT: import.meta.env.AGENTPOT_COMMIT },
      timeout: 20000 + enabled.filter((l) => l.kind === 'openai' && l.config.stream).length * 10000,
      maxBuffer: 1024 * 1024,
    })
    // Keep configuration out of the process list and environment.
    const stdin = execution.child.stdin
    if (!stdin) throw new Error('Suite input unavailable')
    stdin.on('error', () => execution.child.kill())
    stdin.end(JSON.stringify({ drafts: enabled, decoys }))
    const { stdout } = await execution
    const runs: Run[] = JSON.parse(stdout)
    if (enabled.some((l) => !runs.some((r) => r.lureId === l.id && r.version === l.version)))
      throw new Error('Incomplete suite')
    return {
      ids: saveSuite(runs),
      failed: runs.filter((run) => run.compatibility === 'fail').length,
      suite: runs[0].suite ?? undefined,
    }
  } finally {
    running = false
  }
}
