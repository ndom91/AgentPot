import { getRequestHeaders } from '@tanstack/react-start/server'
import { countOperators, getAuth } from './auth'
import { signupEnabled } from './signup'

export async function readAuthState() {
  const session = await (await getAuth()).api.getSession({ headers: getRequestHeaders() })
  const hasOperator = session ? true : (await countOperators()) > 0
  return { user: session?.user ?? null, hasOperator, signupEnabled: signupEnabled() }
}
