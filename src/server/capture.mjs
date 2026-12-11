const sensitiveKeys = [
  'password',
  'passwd',
  'secret',
  'apikey',
  'accesstoken',
  'refreshtoken',
  'sessiontoken',
  'authorization',
  'cookie',
  'privatekey',
  'clientsecret',
  'credentials',
]
const maxDepth = 16
const maxString = 4096
const maxEvidence = 8192

export function sanitizeEvidence(value) {
  let redacted = false
  let truncated = false

  function visit(item, depth) {
    if (depth > maxDepth) {
      truncated = true
      return '[TRUNCATED: maximum depth]'
    }
    if (typeof item === 'string') {
      if (item.length <= maxString) return item
      truncated = true
      return `${item.slice(0, maxString)}[TRUNCATED]`
    }
    if (Array.isArray(item)) return item.map((entry) => visit(entry, depth + 1))
    if (item && typeof item === 'object') {
      return Object.fromEntries(
        Object.entries(item).map(([key, entry]) => {
          const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '')
          if (sensitiveKeys.some((name) => normalized === name || normalized.endsWith(name))) {
            redacted = true
            return [key, '[REDACTED]']
          }
          return [key, visit(entry, depth + 1)]
        }),
      )
    }
    return item
  }

  const text = JSON.stringify(visit(value, 0), null, 2)
  if (typeof text !== 'string') throw new TypeError('Evidence cannot be serialized')
  if (text.length > maxEvidence) {
    truncated = true
    return { text: `${text.slice(0, maxEvidence)}\n[TRUNCATED]`, redacted, truncated }
  }
  return { text, redacted, truncated }
}
