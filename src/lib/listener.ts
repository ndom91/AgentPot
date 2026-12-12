export const heartbeatInterval = 5000
export const lateMultiplier = 3
export const purgeInterval = 60 * 60 * 1000

export function heartbeatFresh(seen: number, now: number) {
  return seen <= now && now - seen <= heartbeatInterval * lateMultiplier
}

export function listenerState(decoy: { stopped: number | null; seen: number } | null, now: number) {
  if (!decoy) return 'unavailable'
  if (decoy.stopped !== null) return 'down'
  return heartbeatFresh(decoy.seen, now) ? 'listening' : 'late'
}

export function shortDuration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds} s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h`
  return `${Math.floor(seconds / 86400)} d`
}

export function nextPurge(started: number, now: number) {
  return started + (Math.floor((now - started) / purgeInterval) + 1) * purgeInterval
}
