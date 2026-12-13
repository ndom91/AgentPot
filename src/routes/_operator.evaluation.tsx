import { createFileRoute, redirect } from '@tanstack/react-router'

// Keep bookmarked reports and event selections working after the move under Lures.
export const Route = createFileRoute('/_operator/evaluation')({
  beforeLoad: ({ location }) => {
    throw redirect({ to: '/lures/experiments', search: true, hash: location.hash, replace: true })
  },
})
