import { createFileRoute, redirect } from '@tanstack/react-router'
import { AccountForm } from '../components/AccountForm'
import { getAuthState, getPublicInfo } from '../server/session'

export const Route = createFileRoute('/signup')({
  beforeLoad: async () => {
    const state = await getAuthState()
    if (!state.hasOperator) throw redirect({ to: '/setup' })
    // Signing up signs the new account in, so a signed-in visitor would silently switch accounts.
    if (state.user) throw redirect({ to: '/' })
    if (!state.signupEnabled) throw redirect({ to: '/login' })
  },
  loader: () => getPublicInfo(),
  head: () => ({ meta: [{ title: 'Create an account · AgentPot' }] }),
  component: Signup,
})

function Signup() {
  return <AccountForm mode="signup" info={Route.useLoaderData()} />
}
