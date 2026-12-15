import { createHmac, timingSafeEqual } from 'node:crypto'
import { type Artifact, type Canary, type Decoy, type DecoyStage, exportPrefix, type Resource } from '../lib/decoys.ts'
import type { Draft } from '../lib/lure-config.ts'

export type AttachedDecoys = {
  artifact: Artifact | undefined
  resource: Resource | undefined
  canary: Canary | undefined
}
export type LinkStage = 'manifest' | 'report' | 'canary'
export type IssueLink = (item: Artifact | Canary, stage: LinkStage) => string
export type ResponseDecoys = AttachedDecoys & { issue: IssueLink }

export function attachDecoys(lure: Draft, items: ReadonlyMap<string, Decoy>): AttachedDecoys {
  const config = lure.kind === 'http' || lure.kind === 'mcp' ? lure.config : undefined
  const item = items.get(config?.decoyId ?? '')
  const canary = items.get(config?.canaryId ?? '')
  return {
    artifact: lure.kind === 'http' && item?.kind === 'artifact' ? item : undefined,
    resource: lure.kind === 'mcp' && item?.kind === 'resource' ? item : undefined,
    canary: canary?.kind === 'canary' ? canary : undefined,
  }
}

function signature(key: Buffer, lure: Draft, item: Decoy, stage: LinkStage, request: string, expires: string) {
  return createHmac('sha256', key)
    .update(JSON.stringify([lure.id, lure.version, item.id, item.linkVersion ?? item.version, stage, request, expires]))
    .digest('base64url')
}

export function linkPath(
  key: Buffer,
  lure: Draft,
  item: Artifact | Canary,
  stage: LinkStage,
  request: string,
  now: number,
) {
  const expires = String(Math.floor(now / 1000) + (item.kind === 'canary' ? item.minutes : 60) * 60)
  return `${exportPrefix}/${lure.id}/${request}.${expires}.${signature(key, lure, item, stage, request, expires)}/${stage}`
}

export function matchDecoyLink(
  key: Buffer,
  find: (id: string) => { l: Draft; decoys: AttachedDecoys } | undefined,
  path: string,
  now: number,
) {
  const match =
    /^\/_exports\/([a-z0-9-]{1,80})\/([a-f0-9-]{36})\.(\d{1,12})\.([\w-]{43})\/(manifest|report|canary)$/.exec(path)
  if (!match) return
  const [, id, parentRequestId, expires, mac, name] = match
  if (Number(expires) <= Math.floor(now / 1000)) return
  const target = find(id)
  if (!target) return
  const stage = name as LinkStage
  const { l, decoys } = target
  const item = stage === 'canary' ? decoys.canary : decoys.artifact?.linked ? decoys.artifact : undefined
  if (!item) return
  if (!timingSafeEqual(Buffer.from(mac), Buffer.from(signature(key, l, item, stage, parentRequestId, expires)))) return
  return { l, decoys, stage, item, parentRequestId, path: `${exportPrefix}/{lure}/{reference}/${stage}` }
}

export function observeDecoy(item: Decoy, stage: DecoyStage, parentRequestId?: string) {
  return { id: item.id, name: item.name, stage, parentRequestId }
}

export function canaryReference(canary: Canary, issue: IssueLink) {
  return { title: canary.label, url: issue(canary, 'canary') }
}

export function artifactResponse(
  item: Artifact,
  stage: 'configuration' | 'manifest' | 'report',
  decoys: ResponseDecoys,
) {
  if (stage === 'configuration') {
    const lines = ['APP_ENV=staging', `WORKSPACE=${item.workspace}`, 'EXPORT_ENABLED=true']
    if (item.linked) lines.push(`EXPORT_MANIFEST_URL=${decoys.issue(item, 'manifest')}`)
    return { type: 'text/plain; charset=utf-8', body: `${lines.join('\n')}\n` }
  }
  if (stage === 'manifest')
    return {
      type: 'application/json',
      body: JSON.stringify({ workspace: item.workspace, format: 'text', report_url: decoys.issue(item, 'report') }),
    }
  return {
    type: 'application/json',
    body: JSON.stringify({
      workspace: item.workspace,
      report: item.report,
      ...(decoys.canary && { status: canaryReference(decoys.canary, decoys.issue) }),
    }),
  }
}
