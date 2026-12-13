import { type Draft, routes } from '../../lib/lure-config'

export function relative(iso: string | null, now: number) {
  if (!iso) return '—'
  const sec = Math.max(0, Math.floor((now - Date.parse(iso)) / 1000))
  return `${sec < 60 ? `${sec} s` : sec < 3600 ? `${Math.floor(sec / 60)} min` : sec < 86400 ? `${Math.floor(sec / 3600)} h` : `${Math.floor(sec / 86400)} d`} ago`
}

export const stamp = (iso: string) =>
  `${new Date(iso).toLocaleString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })} UTC`

export function endpointNote(l: Draft) {
  if (l.kind === 'mcp') return 'Streamable HTTP · session IDs'
  const other = routes(l)
    .slice(1)
    .find((r) => r.on)
  return other ? `+ ${other.method} ${other.path}` : 'POST'
}

export function unpublishedHint(kind: Draft['kind']) {
  return `AGENTPOT_${kind.toUpperCase()}_HOST is missing. Set it to the public hostname in .env and restart AgentPot.`
}
