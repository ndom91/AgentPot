const MAX_PATH = 80
const MAX_ID = 128
const SHOWN_ID = 24

export const DEFAULT_MISSING =
  "There's no page at this address. It may never have existed, or retention purged the session it pointed to."

function cut(value: string, max: number) {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

/** A request path shortened for display, at most 80 characters. */
export function requestPath(pathname: string) {
  return cut(pathname, MAX_PATH)
}

function decode(segment: string) {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * Describes a console path that matched nothing. The path is visitor-controllable in the sense that
 * anyone can type it, so callers must render the result as text, never as HTML.
 */
export function describeMissing(pathname: string, retentionDays?: number) {
  const entity = pathname.match(/^\/(sessions|events)\/([^/]+)\/?$/)
  const id = entity ? cut(decode(entity[2]), MAX_ID) : undefined
  let message = DEFAULT_MISSING
  if (entity && id) {
    const kind = entity[1] === 'sessions' ? 'Session' : 'Event'
    const retention = retentionDays ? ` Retention keeps ${retentionDays} ${retentionDays === 1 ? 'day' : 'days'}.` : ''
    message = `${kind} ${cut(id, SHOWN_ID)} isn't stored any more.${retention}`
  }
  return { path: requestPath(pathname), id, message }
}
