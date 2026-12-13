import { isIP, SocketAddress } from 'node:net'

function privateIPv4(ip?: string) {
  return !!ip && isIP(ip) === 4 && /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(ip)
}

// Remote proxies are opt-in. Never expose a wildcard listener or trust a subnet.
export function privateBind(env = process.env) {
  const ip = env.AGENTPOT_BIND_IP
  if (ip === undefined) return null
  const proxy = env.AGENTPOT_PROXY_IP
  if (!privateIPv4(ip) || !privateIPv4(proxy) || ip === proxy)
    throw new Error('AGENTPOT_BIND_IP and AGENTPOT_PROXY_IP must be distinct private IPv4 addresses')
  return ip
}

export function consoleProxy(env = process.env) {
  const ip = env.AGENTPOT_CONSOLE_PROXY_IP
  if (!ip || !privateIPv4(ip))
    throw new Error('Set AGENTPOT_CONSOLE_PROXY_IP to the private IPv4 address of the console proxy')
  return ip
}

export function proxiedDecoy() {
  return process.env.AGENTPOT_CONTAINER === '1' || process.env.AGENTPOT_PROXY_IP !== undefined
}

export function endpointBases(address?: string) {
  if (!proxiedDecoy()) {
    const local = `http://${address ?? `[::1]:${process.env.AGENTPOT_DECOY_PORT || 8081}`}`
    return { openai: local, mcp: local, http: local, a2a: local }
  }
  const hosts = publicHosts()
  return {
    openai: `https://${hosts.openai}`,
    mcp: `https://${hosts.mcp}`,
    http: hosts.http ? `https://${hosts.http}` : null,
    a2a: hosts.a2a ? `https://${hosts.a2a}` : null,
  }
}

export function consoleOrigin(env = process.env) {
  if (!env.BETTER_AUTH_URL) return null
  const url = new URL(env.BETTER_AUTH_URL)
  if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null
  if (url.protocol !== 'https:' || url.origin !== env.BETTER_AUTH_URL.replace(/\/$/, ''))
    throw new Error('Use an HTTPS origin for BETTER_AUTH_URL')
  if (
    [env.AGENTPOT_OPENAI_HOST, env.AGENTPOT_MCP_HOST, env.AGENTPOT_HTTP_HOST, env.AGENTPOT_A2A_HOST].some(
      (host) => host?.toLowerCase() === url.hostname,
    )
  )
    throw new Error('The console and decoys must have different hostnames')
  return url.origin
}

export function publicHosts(env = process.env) {
  const hosts = {
    openai: env.AGENTPOT_OPENAI_HOST?.toLowerCase(),
    mcp: env.AGENTPOT_MCP_HOST?.toLowerCase(),
    http: env.AGENTPOT_HTTP_HOST?.toLowerCase() || undefined,
    a2a: env.AGENTPOT_A2A_HOST?.toLowerCase() || undefined,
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
