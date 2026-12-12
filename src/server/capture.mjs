export const sensitiveKeys = [
  'password',
  'passwd',
  'secret',
  'apikey',
  'token',
  'authorization',
  'authorizationheader',
  'authheader',
  'accesskey',
  'privatekeypem',
  'passphrase',
  'bearer',
  'credential',
  'cookie',
  'privatekey',
  'clientsecret',
  'credentials',
]
const maxDepth = 16
export const maxString = 4096
export const maxEvidence = 8192
export const redaction = '[redacted]'

export function sanitizeEvidence(value) {
  let redacted = false
  let truncated = false
  let droppedStringBytes = 0
  let depthLimited = false

  function visit(item, depth) {
    if (depth > maxDepth) {
      truncated = true
      depthLimited = true
      return '[TRUNCATED: maximum depth]'
    }
    if (typeof item === 'string') {
      if (item.length <= maxString) return item
      truncated = true
      const prefix = item.slice(0, maxString).replace(/[\uD800-\uDBFF]$/, '')
      droppedStringBytes += Buffer.byteLength(item.slice(prefix.length))
      return `${prefix}[TRUNCATED]`
    }
    if (Array.isArray(item)) return item.map((entry) => visit(entry, depth + 1))
    if (item && typeof item === 'object') {
      return Object.fromEntries(
        Object.entries(item).map(([key, entry]) => {
          const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '')
          if (sensitiveKeys.some((name) => normalized === name || normalized.endsWith(name))) {
            redacted = true
            return [key, redaction]
          }
          return [key, visit(entry, depth + 1)]
        }),
      )
    }
    return item
  }

  const text = JSON.stringify(visit(value, 0), null, 2)
  if (typeof text !== 'string') throw new TypeError('Evidence cannot be serialized')
  const prefix = text.slice(0, maxEvidence).replace(/[\uD800-\uDBFF]$/, '')
  const droppedJsonBytes = Buffer.byteLength(text.slice(prefix.length))
  return {
    text: droppedJsonBytes ? `${prefix}\n[TRUNCATED]` : text,
    redacted,
    truncated: truncated || droppedJsonBytes > 0,
    droppedStringBytes,
    droppedJsonBytes,
    depthLimited,
  }
}
