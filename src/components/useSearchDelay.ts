import { useEffect, useRef } from 'react'

export function useSearchDelay() {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  function cancel() {
    clearTimeout(timer.current)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  return {
    cancel,
    schedule(search: () => void) {
      cancel()
      timer.current = setTimeout(search, 250)
    },
  }
}
