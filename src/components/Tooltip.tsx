import * as RTooltip from '@radix-ui/react-tooltip'
import type { ReactNode } from 'react'

export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <RTooltip.Provider delayDuration={180} skipDelayDuration={350}>
      {children}
    </RTooltip.Provider>
  )
}

type TooltipProps = {
  label: ReactNode
  children: ReactNode
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
}

export function Tooltip({ label, children, side = 'bottom', align = 'center' }: TooltipProps) {
  return (
    <RTooltip.Root>
      <RTooltip.Trigger asChild>{children}</RTooltip.Trigger>
      <RTooltip.Portal>
        <RTooltip.Content className="app-tooltip" side={side} align={align} sideOffset={10} collisionPadding={8}>
          {label}
          <RTooltip.Arrow className="app-tooltip-arrow" width={10} height={5} />
        </RTooltip.Content>
      </RTooltip.Portal>
    </RTooltip.Root>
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
