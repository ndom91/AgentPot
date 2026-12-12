import { z } from 'zod'

export const setFilter = z.object({
  mode: z.enum(['include', 'exclude']),
  values: z.array(z.string().max(256)).max(512),
})
export type SetFilter = z.infer<typeof setFilter>
export const ALL_SET_FILTER: SetFilter = { mode: 'exclude', values: [] }
export const DEFAULT_STATUS: SetFilter = { mode: 'exclude', values: ['404'] }

export function isSetFilterActive(filter: SetFilter) {
  return filter.mode === 'include' || filter.values.length > 0
}

export function setFilterIncludes(filter: SetFilter, value: string) {
  return filter.values.includes(value) === (filter.mode === 'include')
}

export function setFilterFromChecked(options: readonly string[], checked: ReadonlySet<string>): SetFilter {
  const unchecked = options.filter((o) => !checked.has(o))
  if (!unchecked.length) return ALL_SET_FILTER
  if (unchecked.length <= options.length / 2) return { mode: 'exclude', values: unchecked }
  return { mode: 'include', values: options.filter((o) => checked.has(o)) }
}
