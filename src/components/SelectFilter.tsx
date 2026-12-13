import { ChevronDown } from 'lucide-react'

export function SelectFilter({
  label,
  options,
  value,
  defaultValue = '',
  onChange,
}: {
  label: string
  options: Record<string, string>
  value?: string
  defaultValue?: string
  onChange: (value: string | undefined) => void
}) {
  return (
    <label className="ap-filter" data-active={!!value && value !== defaultValue}>
      {label}
      <select value={value ?? defaultValue} onChange={(e) => onChange(e.currentTarget.value || undefined)}>
        {Object.entries(options).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
      <ChevronDown size={12} aria-hidden="true" />
    </label>
  )
}
