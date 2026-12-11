import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

if (existsSync('.env')) process.loadEnvFile('.env')

const development = process.argv[2] === 'dev'
const operatorPort = development ? 5173 : Number.parseInt(process.env.PORT || '3000', 10)
// Shown on the sign-in page; both servers below bind to loopback on this port.
process.env.AGENTPOT_OPERATOR_ADDRESS = `127.0.0.1:${operatorPort}`
const app = development
  ? spawn('pnpm', ['exec', 'vite', 'dev', '--host', '127.0.0.1', '--port', String(operatorPort)], { stdio: 'inherit' })
  : spawn(process.execPath, ['prod-server.mjs'], { stdio: 'inherit' })
const decoy = spawn(process.execPath, ['src/server/decoy.mjs'], { stdio: 'inherit' })
let stopping = false

function stop(code) {
  if (stopping) return
  stopping = true
  app.kill('SIGTERM')
  decoy.kill('SIGTERM')
  process.exitCode = code
}

app.on('exit', (code) => stop(code ?? 1))
decoy.on('exit', (code) => stop(code ?? 1))
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
