import { Check } from 'lucide-react'
import type { ComponentProps } from 'react'
import './checkbox.css'

export function CheckMark() {
  return (
    <span className="ap-check" aria-hidden="true">
      <Check size={12} strokeWidth={3} />
    </span>
  )
}

export function Checkbox(props: Omit<ComponentProps<'input'>, 'type'>) {
  return (
    <span className="ap-checkbox">
      <input {...props} type="checkbox" />
      <CheckMark />
    </span>
  )
}
