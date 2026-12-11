import { getRequestHeaders } from '@tanstack/react-start/server'
import { getAuth } from './auth'

export async function requireSession() {
  const session = await (await getAuth()).api.getSession({ headers: getRequestHeaders() })
  if (!session) throw new Error('Unauthorized')
  return session
}
