import { Select } from './Select'

export function SelectFilter({
  name,
  label,
  options,
  value,
  defaultValue = '',
  onChange,
}: {
  name?: string
  label: string
  options: Record<string, string>
  value?: string
  defaultValue?: string
  onChange?: (value: string | undefined) => void
}) {
  return (
    <label className="ap-filter" data-active={!!value && value !== defaultValue}>
      {label}
      <Select
        name={name}
        {...(onChange
          ? { value: value ?? defaultValue, onChange: (e) => onChange(e.currentTarget.value || undefined) }
          : { defaultValue })}
      >
        {Object.entries(options).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </Select>
    </label>
  )
}
