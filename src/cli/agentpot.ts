import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { parseArgs } from 'node:util'
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../lib/credentials.ts'
import { authDatabasePath } from '../server/private-db.ts'
import { listUsers, resetPassword, UserError } from './users.ts'

const usage = `Run on the AgentPot host, using AGENTPOT_AUTH_DB (default ./data/auth.sqlite).

  pnpm user:create [--username <name>]          Create an operator
  pnpm user:list                              List operator usernames
  pnpm user:reset-password [--username <name>] Reset a password and revoke that user's sessions

Equivalent: pnpm agentpot <create-user|list-users|reset-password>`

async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (!command || command === '--help' || args.includes('--help')) return console.log(usage)
  if (!['create-user', 'list-users', 'reset-password'].includes(command)) throw new UserError(usage)
  const { values } = parseArgs({ args, options: { username: { type: 'string' } } })
  if (existsSync('.env')) process.loadEnvFile('.env')
  const databasePath = authDatabasePath()
  if (command === 'list-users') {
    if (values.username !== undefined) throw new UserError(usage)
    const names = listUsers(databasePath)
    console.log(names.join('\n') || 'No operators yet.')
    return
  }

  // Keep readline's terminal editing, but never echo password input.
  let hidden = command !== 'create-user' || values.username !== undefined
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!hidden) process.stdout.write(chunk)
      done()
    },
  })
  const rl = createInterface({ input: process.stdin, output, terminal: !!process.stdin.isTTY })
  const lines = rl[Symbol.asyncIterator]()
  rl.once('line', () => {
    hidden = true
  })
  async function ask(question: string) {
    process.stdout.write(question)
    const line = await lines.next()
    process.stdout.write('\n')
    if (line.done) throw new UserError('Input cancelled.')
    return line.value
  }
  try {
    const username = values.username ?? (command === 'create-user' ? await ask('Username: ') : undefined)
    const password = await ask(`New password (${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} characters): `)
    if (password !== (await ask('Confirm password: '))) throw new UserError("Passwords don't match.")
    if (command === 'reset-password') {
      const name = await resetPassword({ databasePath, password, username })
      console.log(`Password updated for "${name}". All sessions for this operator were signed out.`)
      return
    }

    const { initializeAuth, registerOperator } = await import('../server/auth.ts')
    const auth = await initializeAuth({ autoSignIn: false })
    const error = await registerOperator(auth, username ?? '', password)
    if (error === 'taken') throw new UserError('That username is already taken.')
    if (error === 'username') throw new UserError('Use 3–30 letters, numbers, dots or underscores for the username.')
    if (error === 'password')
      throw new UserError(`Use ${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} characters for the password.`)
    console.log(`Created operator "${username}".`)
  } finally {
    rl.close()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Operator command failed.')
  process.exitCode = 1
})
