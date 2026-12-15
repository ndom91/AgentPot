import { useBlocker } from '@tanstack/react-router'
import { DiscardChanges } from './Common'

export function UnsavedChanges({ dirty }: { dirty: boolean }) {
  const blocker = useBlocker({
    disabled: !dirty,
    enableBeforeUnload: dirty,
    withResolver: true,
    shouldBlockFn: ({ current, next }) => {
      if (current.pathname !== next.pathname) return true
      if (current.fullPath === '/decoys' && next.fullPath === '/decoys')
        return current.search.edit !== next.search.edit || current.search.kind !== next.search.kind
      if (current.fullPath === '/lures/new' && next.fullPath === '/lures/new')
        return current.search.kind !== next.search.kind
      // Switching between Settings, Activity and Test keeps the same draft.
      return false
    },
  })
  if (blocker.status !== 'blocked') return null
  return <DiscardChanges stay={blocker.reset} discard={blocker.proceed} />
}
