import { ErrorCode } from '@modelcontextprotocol/sdk/types.js'

export function failureCategory(error: unknown) {
  if (error instanceof Error) {
    const code = 'code' in error ? error.code : null
    if (error.name === 'TimeoutError' || code === ErrorCode.RequestTimeout) return 'Timeout'
    if (code === 'ERR_ASSERTION' || error instanceof SyntaxError) return 'Unexpected response'
    if (typeof code === 'number') return 'Protocol error'
  }
  return 'Client error'
}
