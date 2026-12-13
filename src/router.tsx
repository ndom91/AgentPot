import { QueryClient } from '@tanstack/react-query'
import { createRouter } from '@tanstack/react-router'
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import { createIsomorphicFn } from '@tanstack/react-start'
import { setResponseHeader } from '@tanstack/react-start/server'
import { ConsoleError } from './components/ConsoleError'
import { NotFound } from './components/NotFound'
import { navigationMotion } from './lib/navigation-motion'
import { routeTree } from './routeTree.gen'

// Start emits inline hydration scripts. Only authorize scripts from this render.
const scriptNonce = createIsomorphicFn().server(() => {
  if (!import.meta.env.PROD) return
  const nonce = crypto.randomUUID()
  setResponseHeader(
    'Content-Security-Policy',
    `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
  )
  return nonce
})

export function getRouter() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: typeof window === 'undefined' ? Infinity : 60_000 } },
  })
  const router = createRouter({
    ssr: { nonce: scriptNonce() },
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultViewTransition: navigationMotion(),
    defaultPreload: 'intent',
    defaultPendingMs: 500,
    defaultPendingMinMs: 250,
    // Server render shows a failing route's own error component in place, so every route needs one.
    defaultErrorComponent: ConsoleError,
    defaultNotFoundComponent: NotFound,
  })
  setupRouterSsrQueryIntegration({ router, queryClient })
  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
