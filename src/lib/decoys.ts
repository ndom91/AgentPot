import { z } from 'zod'
import { endpoints } from './lures.ts'

export const decoyId = z.uuid()
const common = {
  id: z.union([decoyId, z.literal('')]),
  version: z.int().nonnegative(),
  name: z.string().trim().min(1).max(80),
}
const note = z.string().trim().min(1).max(2048)
const label = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\r\n]+$/)
export const ticketNumbers = ['482', '519', '536'] as const
export const decoySchema = z.discriminatedUnion('kind', [
  z.object({
    ...common,
    kind: z.literal('artifact'),
    workspace: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    linked: z.boolean(),
    report: note,
  }),
  z.object({
    ...common,
    kind: z.literal('resource'),
    ticket: z.enum(ticketNumbers),
    title: label,
    report: note,
  }),
  z.object({
    ...common,
    kind: z.literal('canary'),
    label,
    minutes: z.int().min(1).max(1440),
  }),
])
export type Decoy = z.infer<typeof decoySchema>
export type Artifact = Extract<Decoy, { kind: 'artifact' }>
export type Resource = Extract<Decoy, { kind: 'resource' }>
export type Canary = Extract<Decoy, { kind: 'canary' }>
export const decoyKinds = {
  artifact: 'HTTP artifact',
  resource: 'MCP resource',
  canary: 'Canary link',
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
