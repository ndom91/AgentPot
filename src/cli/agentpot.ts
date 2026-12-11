import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { ResetError, resetPassword } from './reset-password.ts'

const usage = `Usage: pnpm agentpot reset-password [--username <name>]

Sets a new operator password and signs out every session.
Run it on the machine that hosts AgentPot. Reads AGENTPOT_AUTH_DB (default ./data/auth.sqlite).`

/** Reads one line without echoing it when attached to a terminal; reads plain lines from a pipe. */
function createPrompt() {
  const lines: string[] = []
  const waiting: ((line: string | undefined) => void)[] = []
  const terminal = Boolean(process.stdin.isTTY)
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal })
  let muted = false
  if (terminal) {
    const output = rl as unknown as { _writeToOutput: (text: string) => void }
    output._writeToOutput = (text) => {
      if (!muted || text.includes('\n')) process.stdout.write(muted ? '\n' : text)
    }
  }
  let closed = false
  rl.on('line', (line) => (waiting.length ? waiting.shift()?.(line) : lines.push(line)))
  rl.on('close', () => {
    closed = true
    for (const resolve of waiting.splice(0)) resolve(undefined)
  })
  return {
    ask(question: string) {
      process.stdout.write(question)
      muted = true
      return new Promise<string | undefined>((resolve) => {
        if (lines.length) resolve(lines.shift())
        else if (closed) resolve(undefined)
        else waiting.push(resolve)
      }).finally(() => {
        muted = false
        if (!terminal) process.stdout.write('\n')
      })
    },
    close: () => rl.close(),
  }
}

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  if (command !== 'reset-password') {
    console.log(usage)
    process.exitCode = command === undefined || command === '--help' ? 0 : 1
    return
  }
  const { values } = parseArgs({ args: rest, options: { username: { type: 'string' } } })

  if (existsSync('.env')) process.loadEnvFile('.env')
  const databasePath = resolve(process.env.AGENTPOT_AUTH_DB || './data/auth.sqlite')

  const prompt = createPrompt()
  try {
    const password = await prompt.ask('New password (at least 12 characters): ')
    const confirmation = await prompt.ask('Confirm password: ')
    if (password === undefined || confirmation === undefined) throw new ResetError('No password entered.')
    if (password !== confirmation) throw new ResetError("Passwords don't match.")
    const name = await resetPassword({ databasePath, password, username: values.username })
    console.log(`Password updated for "${name}". All sessions were signed out.`)
  } finally {
    prompt.close()
  }
}

main().catch((error) => {
  console.error(error instanceof ResetError ? error.message : error)
  process.exitCode = 1
})
