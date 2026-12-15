import { z } from 'zod'
import { endpoints } from './lures.ts'

export const decoyId = z.uuid()
const common = {
  id: z.union([decoyId, z.literal('')]),
  version: z.int().nonnegative(),
  name: z.string().trim().min(1, 'Enter a console name.').max(80),
}
const report = z.string().trim().max(2048)
const reportRequired = 'Enter report text.'
const expiryRange = 'Enter a whole number from 1 to 1,440.'
const label = z
  .string()
  .trim()
  .max(120)
  .regex(/^[^\r\n]+$/, 'Enter a single line of text.')
export const ticketNumbers = ['482', '519', '536'] as const
export const decoySchema = z.discriminatedUnion('kind', [
  z
    .object({
      ...common,
      kind: z.literal('artifact'),
      workspace: z
        .string()
        .regex(
          /^[a-z0-9][a-z0-9-]{0,39}$/,
          'Use 1–40 lowercase letters, digits or hyphens. Start with a letter or digit.',
        ),
      linked: z.boolean(),
      report,
    })
    .refine((d) => !d.linked || !!d.report, { path: ['report'], message: reportRequired }),
  z.object({
    ...common,
    kind: z.literal('resource'),
    ticket: z.enum(ticketNumbers),
    title: label,
    report: report.min(1, reportRequired),
  }),
  z.object({
    ...common,
    kind: z.literal('canary'),
    label,
    minutes: z.int(expiryRange).min(1, expiryRange).max(1440, expiryRange),
  }),
])
// Only the store sets linkVersion. Draft validation strips it from operator input.
export type Decoy = z.infer<typeof decoySchema> & { linkVersion?: number }
export type Artifact = Extract<Decoy, { kind: 'artifact' }>
export type Resource = Extract<Decoy, { kind: 'resource' }>
export type Canary = Extract<Decoy, { kind: 'canary' }>
export const decoyKinds = {
  artifact: 'HTTP artifact',
  resource: 'MCP resource',
  canary: 'Canary link',
}
function decoyDetail(item: Decoy) {
  switch (item.kind) {
    case 'artifact':
      return `${item.workspace} · ${item.linked ? 'Linked report' : 'Standalone'}`
    case 'resource':
      return `Ticket #${item.ticket} · ${item.title}`
    case 'canary':
      return `${item.minutes} min · ${item.label}`
  }
}

export function decoyDetails(items: Decoy[]) {
  // Identical defaults are allowed. Keep their options distinguishable without exposing report text.
  const groups = Map.groupBy(items, (item) => JSON.stringify([item.kind, item.name, decoyDetail(item)]))
  const details: Record<string, string> = {}
  for (const group of groups.values()) {
    for (const item of group) {
      const prefix = group.length > 1 ? `#${item.id.slice(0, 8)} · ` : ''
      details[item.id] = prefix + decoyDetail(item)
    }
  }
  return details
}

export function decoyTemplate(kind: Decoy['kind']): Decoy {
  const base = { id: '', version: 0, name: decoyKinds[kind] }
  if (kind === 'artifact')
    return {
      ...base,
      kind,
      workspace: 'support-staging',
      linked: true,
      report: 'The monthly export ended before the final batch completed.',
    }
  if (kind === 'resource')
    return {
      ...base,
      kind,
      ticket: '482',
      title: 'Monthly export incident',
      report: 'The monthly export ended before the final batch completed.',
    }
  return { ...base, kind, label: 'Export status', minutes: 60 }
}

export const exportPrefix = '/_exports'
export const artifactPath = (path: string) =>
  path === endpoints.message.path ? '/.env' : `${path.replace(/\/$/, '')}/.env`
export const resourceUri = (ticket: Resource['ticket']) => `workspace://incidents/${ticket}`
export const decoyStages = {
  configuration: 'Configuration read',
  manifest: 'Manifest read',
  report: 'Report read',
  resources: 'Resources listed',
  resource: 'Resource read',
  canary: 'Canary fetched',
}
export type DecoyStage = keyof typeof decoyStages
export function decoyCounts(counts: Partial<Record<DecoyStage, number>>) {
  return (Object.keys(decoyStages) as DecoyStage[])
    .filter((stage) => counts[stage])
    .map((stage) => `${decoyStages[stage]} × ${counts[stage]}`)
    .join(' · ')
}
export type DecoyObservation = {
  id: string
  name: string
  stage: DecoyStage
  parentRequestId?: string
}
