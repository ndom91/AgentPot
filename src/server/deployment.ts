import { isIP, SocketAddress } from 'node:net'

export function publicHosts(env = process.env) {
  const hosts = {
    openai: env.AGENTPOT_OPENAI_HOST?.toLowerCase(),
    mcp: env.AGENTPOT_MCP_HOST?.toLowerCase(),
    http: env.AGENTPOT_HTTP_HOST?.toLowerCase() || undefined,
  }
  const names = Object.values(hosts).filter(Boolean)
  if (
    !hosts.openai ||
    !hosts.mcp ||
    new Set(names).size !== names.length ||
    names.some(
      (name) => !name || name.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(name),
    )
  ) {
    throw new Error('Set distinct public DNS names without schemes, ports or paths')
  }
  return hosts
}

// Only the single directly connected proxy may supply a single literal client IP.
export function proxyPolicy(env = process.env) {
  const hosts = publicHosts(env)
  const proxy = env.AGENTPOT_PROXY_IP
  if (!proxy || !isIP(proxy)) throw new Error('Set AGENTPOT_PROXY_IP to the proxy address')
  if (!['metadata', 'content'].includes(env.AGENTPOT_CAPTURE ?? '')) throw new Error('Set an explicit capture mode')
  return { hosts, proxy }
}

export function clientAddress(value?: string) {
  if (!value || value.includes('%') || !isIP(value)) return null
  if (isIP(value) === 4) return value
  return new SocketAddress({ address: value, family: 'ipv6' }).address.replace(/^::ffff:(?=\d+\.)/, '')
}
