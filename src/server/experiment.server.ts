import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Run } from '../lib/evaluation'
import { family } from '../lib/lure-config'
import { database } from './database'
import { saveSuite } from './evaluation-store'
import { readLures } from './lure-store'

let running = false

export async function runSuite() {
  if (running) return null
  running = true
  try {
    const enabled = [
      ...new Set(
        readLures(database())
          .filter((l) => l.enabled)
          .map((l) => family(l.kind)),
      ),
    ]
    if (!enabled.length) return []
    const { stdout } = await promisify(execFile)(process.execPath, ['src/server/experiment.mjs'], {
      env: { AGENTPOT_LURES: enabled.join(',') },
      timeout: 20000,
      maxBuffer: 65536,
    })
    const runs: Run[] = JSON.parse(stdout)
    if (runs.length !== enabled.length * 2) throw new Error('Incomplete suite')
    return saveSuite(runs)
  } finally {
    running = false
  }
}
