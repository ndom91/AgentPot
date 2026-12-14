# Deploy AgentPot on a Linux VPS

Using `pnpm start` instead of Docker? See [bare metal and the HTTPS console](./bare-metal.md).

[Back to AgentPot](../README.md) · [Capture and retention](./evidence.md) · [Lures](./lures.md)

Use a dedicated Linux host with Docker Engine, Docker Compose v2 and an HTTPS reverse proxy. From a fresh checkout, start the containers, create an operator in the console container, then sign in at your HTTPS URL. You don't need Node.js on the host or an SSH tunnel.

| Traffic                        | Destination                           | What it serves          |
| ------------------------------ | ------------------------------------- | ----------------------- |
| `https://llm.example.com`      | Proxy → `172.30.81.2:8081`            | OpenAI-compatible lures |
| `https://mcp.example.com`      | Proxy → `172.30.81.2:8081`            | MCP lures               |
| `https://agentpot.example.com` | Restricted proxy → `172.30.82.2:3000` | Operator console        |

**Use a separate hostname and proxy rule for the console.** Restrict it to your IP or an identity-aware gateway. Compose publishes no ports. The Linux host can reach both internal Docker bridges, so check that `172.30.81.0/29` and `172.30.82.0/29` don't overlap existing routes. Prefer a private console? See [SSH-only access](#ssh-only-access).

## 1. Start the containers

Create a private `.env` in the repository root. Replace all three example names. Use the full HTTPS origin for `BETTER_AUTH_URL` and bare hostnames for the decoys. This command refuses to overwrite an existing file.

```sh
(
  set -eC
  umask 077
  secret=$(openssl rand -hex 32)
  cat > .env <<EOF
BETTER_AUTH_SECRET=$secret
BETTER_AUTH_URL=https://agentpot.example.com
AGENTPOT_OPENAI_HOST=llm.example.com
AGENTPOT_MCP_HOST=mcp.example.com
AGENTPOT_CAPTURE=metadata
EOF
)
```

```sh
docker compose config --quiet
AGENTPOT_COMMIT=$(git rev-parse HEAD) docker compose up -d --build --wait
docker compose ps
```

**Expected:** `decoy` and `console` are healthy, with no published ports. The HTTPS console returns `503` until you create the first operator. Use `docker compose logs --tail 50` if startup fails. Keep the secret stable. Plain `docker compose config` prints it.

## 2. Create the operator account

Run the CLI inside the console container so it uses the same auth volume and secret as the web app:

```sh
docker compose exec console npm run user:create
docker compose exec console npm run user:list
```

Enter a username and confirm a password of 12–128 characters. Check that the second command prints your username. The console is ready immediately. Compose disables web signup, so use `user:create` again for additional operators.

## 3. Configure HTTPS and sign in

Point the three DNS names at your proxy. Choose one row below. Replace the hostnames, TLS settings and `192.0.2.10` (your workstation's public IP). Load the console rule first, then the decoy rule. Validate the configuration before reloading your proxy.

| Proxy     | Console                                                      | Decoys                                       | Setup                                                                                          |
| --------- | ------------------------------------------------------------ | -------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| nginx     | [nginx-console.conf](./reverse-proxy/nginx-console.conf)     | [nginx.conf](./reverse-proxy/nginx.conf)     | Include inside `http`, set certificate paths and run `nginx -t`.                               |
| Caddy 2   | [Caddyfile.console](./reverse-proxy/Caddyfile.console)       | [Caddyfile](./reverse-proxy/Caddyfile)       | Add both site blocks to your Caddyfile. Caddy manages TLS.                                     |
| Traefik 3 | [traefik-console.yaml](./reverse-proxy/traefik-console.yaml) | [traefik.yaml](./reverse-proxy/traefik.yaml) | Set the console upstream to `http://172.30.82.2:3000`. Load both files with the file provider. |

**Keep cookies on the console route.** Preserve `Cookie` and `Set-Cookie`, send `X-Forwarded-Proto: https`, and never apply the decoy credential-stripping middleware to the console. The console trusts only `AGENTPOT_CONSOLE_PROXY_IP` (host gateway `172.30.82.1` by default). A [containerized proxy](#if-your-proxy-is-another-docker-container) needs its own address on each bridge.

Sign in at **https://agentpot.example.com** using your own hostname and refresh the page. You should still see Overview. In **Lures**, check the URLs before enabling public traffic.

The HTTP support agent has no public route by default. To expose it, set `AGENTPOT_HTTP_HOST` to another distinct name, add it to your decoy proxy rule and TLS certificate, and rerun `docker compose up -d --wait`. For an [A2A agent](./lures.md#agent2agent-a2a), set `AGENTPOT_A2A_HOST` to its own hostname and follow the same steps. Forward the `A2A-Version` header to the decoy.

The examples assume the proxy receives Internet traffic directly. Preserve `Host` and **overwrite** `X-Real-IP` with the connection address. Traefik does this by default for untrusted connections. Leave `forwardedHeaders.insecure` off. Don't trust arbitrary client headers or enable upstream caching. If you have another proxy or CDN in front, configure its trusted addresses at the edge first.

**Behind Cloudflare?** With proxied (orange-cloud) DNS, your proxy only sees Cloudflare's edge addresses. Set `AGENTPOT_TRUST_CLOUDFLARE=1` in `.env` and rerun `docker compose up -d --wait`. Keep overwriting `X-Real-IP` with the connection address, and pass Cloudflare's `CF-Connecting-IP` header through unchanged. The examples above already do. The decoy uses that header only when `X-Real-IP` is in [Cloudflare's published ranges](https://www.cloudflare.com/ips/), so a visitor who reaches your proxy directly can't choose their address. A Cloudflare request without the header gets `400`. The header itself is never stored. Restrict your origin to Cloudflare too, for example with firewall rules or [Authenticated Origin Pulls](https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/). This setting covers the decoys only, not the console.

Check proxy logs separately. Request URLs, headers and bodies can contain secrets even when AgentPot stores metadata only. Disable request dumps and review error logs, tracing and access log retention.

### If your proxy is another Docker container

For a proxy using host networking, use the examples as written. Otherwise, set these values in AgentPot's `.env` and rerun `docker compose up -d --wait`:

```dotenv
AGENTPOT_PROXY_IP=172.30.81.3
AGENTPOT_CONSOLE_PROXY_IP=172.30.82.3
```

Attach only the proxy to both bridges. Keep the upstream addresses in the table above. Merge this into **the proxy's** Compose file, keeping its current networks:

```yaml
services:
  proxy: # Replace with the existing service name
    networks:
      default: {}
      agentpot_edge:
        ipv4_address: 172.30.81.3
      agentpot_private:
        ipv4_address: 172.30.82.3
networks:
  agentpot_edge:
    external: true
    name: agentpot_edge # <AgentPot Compose project name>_edge
  agentpot_private:
    external: true
    name: agentpot_private # <AgentPot Compose project name>_private
```

Confirm the network names with `docker network ls`, then recreate the proxy service.

### SSH-only access

To keep the console off the proxy, omit `BETTER_AUTH_URL` from the Compose `.env` or set it to `http://127.0.0.1:3000`. This is the default for existing deployments without a console URL. Skip the console DNS record, proxy rule and `agentpot_private` attachment. Create the operator as in step 2.

For browser access, run this on your workstation, replacing `user@vps`:

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:3000:172.30.82.2:3000 user@vps
```

While the tunnel is open, sign in at [http://127.0.0.1:3000](http://127.0.0.1:3000).

## 4. Verify the boundary

From your workstation, substitute your public names:

```sh
curl -i https://llm.example.com/v1/models
curl -i https://mcp.example.com/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
curl -i https://mcp.example.com/v1/models
curl -i https://llm.example.com/setup
```

**Expected with the default lures:** `200`, `200`, `404`, `404`. The first two return JSON. Neither decoy hostname should ever show a login page. In **Events**, verify that the peer is your public IP, not the bridge address.

| Symptom                     | Check                                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `403` from the decoy        | The connecting proxy must match `AGENTPOT_PROXY_IP` (host gateway `172.30.81.1` by default).                 |
| `403` from the console      | Check the operator IP allowlist and the proxy's address on the private bridge (`AGENTPOT_CONSOLE_PROXY_IP`). |
| `503` from the console      | [Create the first operator](#2-create-the-operator-account) in the running console container.                |
| `400` on the models example | The proxy must send one literal IP in `X-Real-IP`.                                                           |
| `421`                       | Check `Host` against the configured names.                                                                   |
| `502` or timeout            | Check the upstream, Docker network and proxy's access to the bridge.                                         |

## 5. Operate the deployment

- **Capture:** `metadata` omits prompts, message bodies and tool arguments. IPs, selected headers and protocol identifiers remain sensitive. Unknown paths and query strings are discarded, so you won't see a list of arbitrary URLs that scanners tried. See [what gets stored](./evidence.md#what-gets-stored).
- **Limits:** 64 KiB per body, 100 simultaneous connections, 120 requests per minute per IP and 600 total per minute. Configure additional traffic limits at the edge. The decoy's limits don't protect the proxy itself.
- **Storage:** The services share a local SQLite events volume. Only the console mounts the auth volume and receives the auth secret. Treat events, lure settings and reports as untrusted if the decoy is compromised. Monitor disk use and set a filesystem quota: [retention](./evidence.md#retention-and-deletion) doesn't cap total disk space.
- **Isolation:** Both containers run unprivileged with read-only root filesystems and no default Internet route. Internal bridges still allow access to host services on their gateways. Restrict those services with the host firewall.
- **Updates:** Back up `.env` and both volumes with the services stopped. After updating the checkout, run `AGENTPOT_COMMIT=$(git rev-parse HEAD) docker compose build --pull decoy` then `docker compose up -d --wait`. Use `docker compose stop` to pause both services. `docker compose down -v` deletes the databases.
- **Operator accounts:** [Create or list operators](#2-create-the-operator-account) on the VPS. To reset a password, run `docker compose exec console npm run user:reset-password -- --username demo`, replacing `demo` with the operator's username.
