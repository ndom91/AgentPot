import './switch.css'
export function Switch({
  label,
  on,
  change,
  disabled = false,
}: {
  label: string
  on: boolean
  change: (v: boolean) => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      className="ap-switch"
      role="switch"
      aria-label={label}
      aria-checked={on}
      disabled={disabled}
      onClick={() => change(!on)}
    >
      <i />
    </button>
  )
}
