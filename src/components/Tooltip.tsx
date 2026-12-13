import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip'
import type { ReactElement, ReactNode } from 'react'

export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <BaseTooltip.Provider delay={180} timeout={350}>
      {children}
    </BaseTooltip.Provider>
  )
}

type TooltipProps = {
  label: ReactNode
  children: ReactElement
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
}

export function Tooltip({ label, children, side = 'bottom', align = 'center' }: TooltipProps) {
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner className="z-50" side={side} align={align} sideOffset={10} collisionPadding={8}>
          <BaseTooltip.Popup className="app-tooltip">
            {label}
            <BaseTooltip.Arrow className="app-tooltip-arrow" />
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  )
}

export function Hint({ label, className, children }: { label: ReactNode; className?: string; children: ReactNode }) {
  return (
    <Tooltip label={label}>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focusable so keyboard users can open the tooltip */}
      <span className={className} tabIndex={0}>
        {children}
      </span>
    </Tooltip>
  )
}
