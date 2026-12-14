import { BlockList, isIP, SocketAddress } from 'node:net'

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

// Published at https://www.cloudflare.com/ips (checked December 2026). Update when Cloudflare adds ranges.
const cloudflareRanges = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
]

function cloudflareEdges() {
  const edges = new BlockList()
  for (const range of cloudflareRanges) {
    const [network, prefix] = range.split('/')
    edges.addSubnet(network, Number(prefix), isIP(network) === 4 ? 'ipv4' : 'ipv6')
  }
  return edges
}

// Only the single directly connected proxy may supply a single literal client IP.
export function proxyPolicy(env = process.env) {
  const hosts = publicHosts(env)
  const proxy = env.AGENTPOT_PROXY_IP
  if (!proxy || !isIP(proxy)) throw new Error('Set AGENTPOT_PROXY_IP to the proxy address')
  if (!['metadata', 'content'].includes(env.AGENTPOT_CAPTURE ?? '')) throw new Error('Set an explicit capture mode')
  const cloudflare = env.AGENTPOT_TRUST_CLOUDFLARE ?? ''
  if (!['', '0', '1'].includes(cloudflare)) throw new Error('AGENTPOT_TRUST_CLOUDFLARE must be 1 or 0')
  return { hosts, proxy, cloudflare: cloudflare === '1' ? cloudflareEdges() : null }
}

// The proxy reports who connected to it. Only a Cloudflare edge may name the visitor behind it,
// so a direct visitor can't spoof CF-Connecting-IP. A Cloudflare request without one is rejected.
export function visitorAddress(policy: ReturnType<typeof proxyPolicy>, realIp?: string, connectingIp?: string) {
  const peer = clientAddress(realIp)
  if (!peer || !policy.cloudflare?.check(peer, isIP(peer) === 4 ? 'ipv4' : 'ipv6')) return peer
  return clientAddress(connectingIp)
}

export function clientAddress(value?: string) {
  if (!value || value.includes('%') || !isIP(value)) return null
  if (isIP(value) === 4) return value
  return new SocketAddress({ address: value, family: 'ipv6' }).address.replace(/^::ffff:(?=\d+\.)/, '')
}
