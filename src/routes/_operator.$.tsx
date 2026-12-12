import { createFileRoute, notFound } from '@tanstack/react-router'
import { NotFound } from '../components/NotFound'

// Catches every console path no other route matches, inside the operator shell, so the 404
// page gets the sidebar and the same sign-in redirect as real pages.
export const Route = createFileRoute('/_operator/$')({
  head: () => ({ meta: [{ title: 'Not found · AgentPot' }] }),
  loader: () => {
    throw notFound()
  },
  notFoundComponent: NotFound,
})
