export const maxRetainedEvents = 100_000
export const MiB = 1024 ** 2
export const day = 86_400_000
export const limitFields = [
  {
    key: 'days',
    label: 'Retention window',
    min: 1,
    max: 365,
    unit: 'days',
  },
  {
    key: 'maxEvents',
    label: 'Event cap',
    min: 2,
    max: maxRetainedEvents,
    unit: 'events',
  },
  {
    key: 'maxMiB',
    label: 'Evidence cap',
    hint: 'Content and request metadata',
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
