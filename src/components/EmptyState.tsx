import { type ReactNode, useId } from 'react'
import '../empty.css'

type Kind = 'none-yet' | 'waiting' | 'no-match' | 'filtered' | 'removed' | 'error'
type Props = {
  kind: Kind
  title: ReactNode
  lead?: ReactNode
  children?: ReactNode
  primaryAction?: ReactNode
  secondaryActions?: ReactNode
  compact?: boolean
  heading?: 'h1' | 'h2' | 'h3'
}

export function EmptyGrid({ kind, columns }: { kind: Kind; columns: 5 | 7 }) {
  const size = columns === 7 ? 20 : 16
  const pitch = size + 4
  const center = columns + Math.floor(columns / 2)
  const marker = kind === 'waiting' ? columns * 3 - 1 : kind === 'no-match' || kind === 'filtered' ? center : -1
  return (
    <svg
      aria-hidden="true"
      shapeRendering="crispEdges"
      width={columns * pitch - 4}
      height={3 * pitch - 4}
      className={`empty-grid grid-${columns}`}
    >
      {Array.from({ length: 3 * columns }, (_, index) => {
        const x = (index % columns) * pitch
        const y = Math.floor(index / columns) * pitch
        const dashed = kind === 'removed' && index % 2 === 0
        let fill = 'var(--empty-cell)'
        if (
          kind === 'filtered' &&
          [0, 4, columns + 1, 2 * columns - 2, 2 * columns + 2, 3 * columns - 1].includes(index)
        )
          fill = 'var(--empty-filtered)'
        if (index === center && kind === 'none-yet') fill = 'var(--accent)'
        if (index === center && kind === 'error') fill = 'var(--danger)'
        return (
          <g key={`${x}-${y}`}>
            <rect
              x={x}
              y={y}
              width={size}
              height={size}
              fill={dashed ? 'none' : fill}
              stroke={dashed ? 'var(--line-200)' : undefined}
              strokeDasharray="3 2"
            />
            {index === marker && (
              <rect
                x={x - 2.5}
                y={y - 2.5}
                width={size + 5}
                height={size + 5}
                fill="none"
                stroke="var(--fg-200)"
                strokeDasharray="3 2"
              />
            )}
          </g>
        )
      })}
    </svg>
  )
}

export function EmptyState({
  kind,
  title,
  lead,
  children,
  primaryAction,
  secondaryActions,
  compact,
  heading: Heading = 'h2',
}: Props) {
  const id = useId()
  return (
    <section
      className="empty-state"
      aria-labelledby={id}
      role={kind === 'error' ? 'alert' : undefined}
      data-kind={kind}
      data-compact={compact}
    >
      {!compact && <EmptyGrid kind={kind} columns={7} />}
      <EmptyGrid kind={kind} columns={5} />
      <div>
        <Heading className="empty-title" id={id}>
          {title}
        </Heading>
        {lead && <p className="empty-lead">{lead}</p>}
      </div>
      {children}
      {(primaryAction || secondaryActions) && (
        <div className="empty-actions">
          {primaryAction}
          {secondaryActions}
        </div>
      )}
    </section>
  )
}
