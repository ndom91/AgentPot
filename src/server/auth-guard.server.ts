import { getRequestHeaders } from '@tanstack/react-start/server'
import { countOperators, getAuth } from './auth'

export async function readAuthState() {
  const session = await (await getAuth()).api.getSession({ headers: getRequestHeaders() })
  return session ? { user: session.user, hasOperator: true } : { user: null, hasOperator: (await countOperators()) > 0 }
}
