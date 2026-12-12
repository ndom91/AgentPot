export const maxRetainedEvents = 100_000
export const MiB = 1024 ** 2
export const day = 86_400_000
export const limitFields = [
  {
    key: 'days',
    label: 'Retention window',
    hint: 'Events older than this are removed.',
    min: 1,
    max: 365,
    unit: 'days',
  },
  {
    key: 'maxEvents',
    label: 'Event cap',
    hint: 'Oldest events go first when the count is over.',
    min: 2,
    max: maxRetainedEvents,
    unit: 'events',
  },
  {
    key: 'maxMiB',
    label: 'Evidence cap',
    hint: 'Captured content and request metadata, UTF-8.',
    min: 1,
    max: 4096,
    unit: 'MiB',
  },
] as const
export type LimitKey = (typeof limitFields)[number]['key']
export type Limits = Record<LimitKey, number>
export type CaptureMode = 'content' | 'metadata'
export type Selection = { limits: Limits; stripContent?: boolean } | { before: string } | { everything: true }

export function limitError({ min, max, unit }: (typeof limitFields)[number], value: unknown) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
    return `Must be ${min} to ${max.toLocaleString('en-US')} ${unit}.`
}
