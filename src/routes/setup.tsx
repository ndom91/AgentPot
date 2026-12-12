import { createFileRoute, redirect } from '@tanstack/react-router'
import { AccountForm } from '../components/AccountForm'
import { getAuthState } from '../server/session'

export const Route = createFileRoute('/setup')({
  beforeLoad: async () => {
    const state = await getAuthState()
    if (state.hasOperator) throw redirect({ to: state.signedIn ? '/' : '/login' })
  },
  head: () => ({ meta: [{ title: 'Create the operator account · AgentPot' }] }),
  component: Setup,
})

function Setup() {
  return <AccountForm mode="setup" />
}
