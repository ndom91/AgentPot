import { newErrorId, withErrorId } from '../lib/error-id'

// Control characters would let a crafted path or message forge extra log lines.
function clean(value: string, max: number) {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point.
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max)
}

/**
 * Logs a console error with its ID. Only the method and path are logged: never the query string,
 * headers or cookies.
 */
export function logConsoleError(id: string, request: { method: string; path: string }, error: unknown) {
  console.error(`[console-error] ${id} ${clean(request.method, 10)} ${clean(request.path, 200)}`, error)
}

/**
 * Logs a server error and returns the error to send to the browser: same name, message only in
 * development, the stack never, and the ID appended so the error page can show it.
 */
export async function tagServerError(error: unknown) {
  const id = newErrorId()
  let request = { method: 'GET', path: 'unknown' }
  try {
    const { getRequest } = await import('@tanstack/react-start/server')
    const current = getRequest()
    request = { method: current.method, path: new URL(current.url).pathname }
  } catch {}
  logConsoleError(id, request, error)
  const original = error instanceof Error ? error : new Error(String(error))
  const tagged = new Error(withErrorId(import.meta.env.DEV ? original.message : 'Internal error', id))
  tagged.name = import.meta.env.DEV ? original.name : 'Error'
  tagged.stack = import.meta.env.DEV ? original.stack : undefined
  return tagged
}
