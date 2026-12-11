const BASE = 'http://agentpot.invalid'

/** Returns `value` if it is a same-origin relative path, otherwise undefined. */
export function safeNextPath(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.startsWith('/') || value.length > 2048) return undefined
  // Browsers treat backslashes and control characters in URLs leniently, so `/\evil.com` can mean `//evil.com`.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point.
  if (/[\\\u0000-\u001f\u007f]/.test(value) || value.startsWith('//')) return undefined
  try {
    const url = new URL(value, BASE)
    if (url.origin !== BASE) return undefined
    const path = `${url.pathname}${url.search}${url.hash}`
    if (path === '/login' || path.startsWith('/login?') || path.startsWith('/setup')) return undefined
    return path
  } catch {
    return undefined
  }
}
