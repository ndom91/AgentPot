import type { ParsedLocation } from '@tanstack/react-router'

const operatorPage = /^\/(?:analytics|decoys|events|sessions(?:\/[^/]+)?|lures(?:\/[^/]+)?|retention|settings)?$/

type Location = ParsedLocation<Record<string, unknown>>
type Navigation = { fromLocation?: Location; toLocation: Location }

function transition(types: (navigation: Navigation) => string[] | false) {
  // Without typed transitions TanStack falls back to a full-document fade.
  if (typeof CSS === 'undefined' || !CSS.supports('selector(:active-view-transition-type(page))')) return false
  return {
    types: (navigation: Navigation) => {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false
      const motion = types(navigation)
      if (!motion) return false
      if (document.activeViewTransition) {
        document.activeViewTransition.skipTransition()
        return false
      }
      return motion
    },
  }
}

export function stepSession(delta: number) {
  return transition(() => ['page', delta < 0 ? 'backward' : 'forward'])
}

export function navigationMotion() {
  return transition(({ fromLocation: from, toLocation: to }) => {
    if (!from) return false
    const a = from.pathname
    const b = to.pathname
    if (!operatorPage.test(a) || !operatorPage.test(b)) return false
    if (a === b) {
      if (a === '/decoys' && matchMedia('(max-width: 1000px)').matches) {
        const opening = !!(to.search.edit || to.search.kind)
        if (opening !== !!(from.search.edit || from.search.kind)) return ['page', opening ? 'forward' : 'backward']
      }
      if (a === '/events' && inspecting(from) !== inspecting(to)) {
        const direction = inspecting(to) ? 'forward' : 'backward'
        return matchMedia('(max-width: 1000px)').matches ? ['page', direction] : ['inspector']
      }
      if (a === '/' && !!from.search.h !== !!to.search.h && matchMedia('(min-width: 768px)').matches) return ['hour']
      if (a === '/sessions' && from.search.s && to.search.s && from.search.s !== to.search.s) return ['preview']
      if (a.startsWith('/lures/') && from.search.panel !== to.search.panel) return ['rail']
      return false
    }
    if (document.querySelector('.workspace > [data-page-skeleton]')) return ['page']
    if (a === '/lures' && editor(b)) return ['page', 'forward', 'lure']
    if (editor(a) && b === '/lures') return ['page', 'backward', 'lure']
    if ((a === '/lures/new' && editor(b)) || (a === '/sessions' && b.startsWith('/sessions/')))
      return ['page', 'forward']
    if (a.startsWith('/sessions/') && b === '/sessions') return ['page', 'backward']
    if (a === '/analytics' && (b === '/events' || b === '/sessions') && to.searchStr) return ['page', 'forward']
    return ['page']
  })
}

function editor(path: string) {
  return path.startsWith('/lures/') && path !== '/lures/new' && path !== '/lures/experiments'
}

function inspecting({ search }: Location) {
  return !!(search.request || search.event) && !search.closed
}
