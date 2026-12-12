import { createFileRoute, redirect } from '@tanstack/react-router'
import { AccountForm } from '../components/AccountForm'
import { getAuthState } from '../server/session'

export const Route = createFileRoute('/signup')({
  beforeLoad: async () => {
    const state = await getAuthState()
    if (!state.hasOperator) throw redirect({ to: '/setup' })
    // Signing up signs the new account in, so a signed-in visitor would silently switch accounts.
    if (state.signedIn) throw redirect({ to: '/' })
    if (!state.signupEnabled) throw redirect({ to: '/login' })
  },
  head: () => ({ meta: [{ title: 'Create an account · AgentPot' }] }),
  component: Signup,
})

function Signup() {
  return <AccountForm mode="signup" />
}
