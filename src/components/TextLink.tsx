import { createLink } from '@tanstack/react-router'
import type { ComponentProps } from 'react'

export const TextLink = createLink(function TextLink({ className, ...props }: ComponentProps<'a'>) {
  return <a {...props} className={className ? `text-link ${className}` : 'text-link'} />
})
