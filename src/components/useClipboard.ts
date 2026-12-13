import { useEffect, useState } from 'react'

export function useClipboard() {
  const [feedback, setFeedback] = useState<{ message: string }>()
  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(undefined), 2000)
    return () => clearTimeout(timer)
  }, [feedback])

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setFeedback({ message: 'Copied' })
    } catch {
      setFeedback({ message: 'Copy failed' })
    }
  }
  return { copy, message: feedback?.message ?? '' }
}
