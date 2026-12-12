import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Run } from '../lib/evaluation'
import { enabledLures } from '../lib/lures'
import { saveSuite } from './evaluation-store'

let running = false

export async function runSuite() {
  if (running) return null
  running = true
  try {
    const enabled = enabledLures(process.env.AGENTPOT_LURES)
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
