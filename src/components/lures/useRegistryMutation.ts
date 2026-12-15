import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { updateRegistry } from '../../server/lure-actions'

export function useRegistryMutation() {
  const client = useQueryClient()
  const navigate = useNavigate()
  return useMutation({
    mutationFn: (data: Parameters<typeof updateRegistry>[0]['data']) => updateRegistry({ data }),
    onSuccess: async (_, action) => {
      if (action.action === 'delete') await navigate({ to: '/lures', ignoreBlocker: true })
      if (action.action === 'deleteDecoy') await navigate({ to: '/decoys', search: {}, ignoreBlocker: true })
      // The other registry view may still be cached without the newly created decoy or lure.
      // Let its loader fetch fresh data before initializing an attachment draft.
      client.removeQueries({ queryKey: ['lures'], type: 'inactive' })
      await client.invalidateQueries({
        predicate: (q) =>
          ['shell', 'lures', 'requests', 'request', 'sessions', 'history'].includes(String(q.queryKey[0])),
      })
    },
  })
}
