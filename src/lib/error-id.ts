// Error IDs tie the error page an operator sees to the matching line in the server log.
// Server errors carry their ID inside the message, because that's the part that reliably survives
// serialization from server functions to the browser.

const ID = /\[(err_[0-9a-f]{6})\]$/

export function newErrorId() {
  const bytes = crypto.getRandomValues(new Uint8Array(3))
  return `err_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

export function withErrorId(message: string, id: string) {
  return `${message} [${id}]`
}

/** Splits an error message into its text and the server-assigned ID, if it has one. */
export function readErrorId(message: string) {
  const match = message.match(ID)
  return match ? { id: match[1], message: message.slice(0, match.index).trimEnd() } : { id: undefined, message }
}

/** The top `count` "at …" frames of a stack, for the dev-only bug report details. */
export function topFrames(stack: string | undefined, count = 3) {
  return (stack ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('at '))
    .slice(0, count)
}
