import { spawnSync } from 'node:child_process'
import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const revision =
  process.env.AGENTPOT_COMMIT || spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout?.trim()
const commit = revision?.match(/^[0-9a-f]{7,64}$/i)?.[0].slice(0, 7) ?? ''

export default defineConfig({
  define: { 'import.meta.env.AGENTPOT_COMMIT': JSON.stringify(commit) },
  resolve: { tsconfigPaths: true },
  plugins: [tailwindcss(), tanstackStart(), react()],
})
