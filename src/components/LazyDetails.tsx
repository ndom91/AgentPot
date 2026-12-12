import { type ReactNode, useState } from 'react'

export function LazyDetails({ id, summary, children }: { id?: string; summary: ReactNode; children: ReactNode }) {
  const [mounted, setMounted] = useState(false)
  return (
    <details
      id={id}
      className="disclosure"
      onToggle={async (event) => {
        const element = event.currentTarget
        if (element.open) {
          setMounted(true)
          return
        }
        await Promise.allSettled(element.getAnimations({ subtree: true }).map((animation) => animation.finished))
        if (!element.open) setMounted(false)
      }}
    >
      <summary>{summary}</summary>
      <div>{mounted && children}</div>
    </details>
  )
}
