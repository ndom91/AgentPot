import { useLayoutEffect, useRef } from 'react'

// Only fade the first results after an empty state or a visible skeleton.
export function useDataReveal<T extends HTMLElement = HTMLDivElement>(placeholder: boolean) {
  const content = useRef<T>(null)
  const previous = useRef(placeholder)
  useLayoutEffect(() => {
    content.current?.classList.toggle('reveal-data', previous.current && !placeholder)
    previous.current = placeholder
  }, [placeholder])
  return content
}
