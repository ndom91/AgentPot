import type { ComponentProps } from 'react'

export function Select(props: Omit<ComponentProps<'select'>, 'className' | 'multiple'>) {
  return <select {...props} className="ap-select" />
}
