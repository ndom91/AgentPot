import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { consoleOrigin, privateBind } from './src/server/deployment.ts'

if (existsSync('.env')) process.loadEnvFile('.env')
// The combined local launcher must never bind the console to all interfaces.
delete process.env.AGENTPOT_CONTAINER

const development = process.argv[2] === 'dev'
if (development) delete process.env.AGENTPOT_BIND_IP
const bind = privateBind()
const operatorHost = bind && consoleOrigin() ? bind : '127.0.0.1'
const operatorPort = development ? 5173 : Number.parseInt(process.env.PORT || '3000', 10)
process.env.AGENTPOT_INSTANCE = randomUUID()
process.env.AGENTPOT_OPERATOR_ADDRESS = `${operatorHost}:${operatorPort}`
const app = development
  ? spawn('pnpm', ['exec', 'vite', 'dev', '--host', '127.0.0.1', '--strictPort', '--port', String(operatorPort)], {
      stdio: 'inherit',
    })
  : spawn(process.execPath, ['prod-server.mjs'], { stdio: 'inherit' })
const launched = Date.now()
const env = {}
for (const key of [
  'AGENTPOT_DB',
  'AGENTPOT_CAPTURE',
  'AGENTPOT_LURES',
  'AGENTPOT_DECOY_PORT',
  'AGENTPOT_INSTANCE',
  'AGENTPOT_BIND_IP',
  'AGENTPOT_PROXY_IP',
  'AGENTPOT_TRUST_CLOUDFLARE',
  'AGENTPOT_OPENAI_HOST',
  'AGENTPOT_MCP_HOST',
  'AGENTPOT_HTTP_HOST',
  'AGENTPOT_A2A_HOST',
]) {
  if (process.env[key] !== undefined) env[key] = process.env[key]
}
const decoy = spawn(process.execPath, ['src/server/decoy.mjs'], { stdio: 'inherit', env })
let stopping = false

function stop(code) {
  if (stopping) return
  stopping = true
  app.kill('SIGTERM')
  decoy.kill('SIGTERM')
  process.exitCode = code
}

app.on('exit', (code) => stop(code ?? 1))
decoy.on('exit', async () => {
  if (stopping) return
  if (process.env.AGENTPOT_RESTART_ON_DECOY_EXIT === '1') {
    console.error('Decoy stopped. Exiting so the service manager can restart both listeners.')
    stop(1)
    return
  }
  console.error('Decoy stopped. The operator console is still running.')
  try {
    const { listenerStopped } = await import('./src/server/events.mjs')
    listenerStopped(
      process.env.AGENTPOT_INSTANCE,
      `${bind ?? '[::1]'}:${process.env.AGENTPOT_DECOY_PORT || 8081}`,
      launched,
    )
  } catch (error) {
    console.error('Could not record decoy shutdown', error)
  }
})
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
