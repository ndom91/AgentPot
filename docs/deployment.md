# Deploy AgentPot on a Linux VPS

Using `pnpm start` instead of Docker? See [bare metal and the HTTPS console](./bare-metal.md).

[Back to AgentPot](../README.md) · [Capture and retention](./evidence.md) · [Lures](./lures.md)

Use a dedicated Linux host with Docker Engine, Docker Compose v2, SSH and an existing HTTPS reverse proxy. Run the commands from a fresh checkout. You don't need Node.js on the host.

| Traffic                   | Destination                     | What it serves           |
| ------------------------- | ------------------------------- | ------------------------ |
| `https://llm.example.com` | Proxy → `172.30.81.2:8081`      | OpenAI-compatible lures  |
| `https://mcp.example.com` | Proxy → `172.30.81.2:8081`      | MCP lures                |
| `http://127.0.0.1:3000`   | SSH tunnel → `172.30.82.2:3000` | Private operator console |

**Only proxy the decoy.** Compose publishes no ports. Keep inbound access limited to your proxy and administrative SSH. The two internal Docker bridges must not overlap existing routes: check `172.30.81.0/29` and `172.30.82.0/29` before starting. The Linux host can reach both bridges, so use a host with trusted local users and services.

## 1. Start the containers

Create a private `.env` in the repository root. Replace the two names below with your own DNS names, without schemes, paths or ports. This command refuses to overwrite an existing file.

```sh
(
  set -eC
  umask 077
  secret=$(openssl rand -hex 32)
  cat > .env <<EOF
BETTER_AUTH_SECRET=$secret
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

**Expected:** `decoy` and `console` are healthy, with no published ports. Use `docker compose logs --tail 50` if startup fails. Keep the secret stable. Plain `docker compose config` prints it.

## 2. Create the operator account

On the **VPS**, run the CLI inside the console container so it uses the same auth volume and secret as the web app. No browser or SSH tunnel is needed to create an account.

```sh
docker compose exec console node src/cli/agentpot.ts create-user
docker compose exec console node src/cli/agentpot.ts list-users
```

Enter a username and confirm a password of 12–128 characters. Check that the second command prints your username. Compose disables web signup, so use `create-user` again for each additional operator.

### Open the private console

The console has no published port. When you want to use the web UI, run this on **your workstation**, replacing `user@vps`, and leave the tunnel open:

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:3000:172.30.82.2:3000 user@vps
```

Sign in at [http://127.0.0.1:3000](http://127.0.0.1:3000) with the account you just created. Use that exact address. The console rejects other Host values.

In **Lures**, check the URLs before enabling public traffic. The HTTP support agent has no public route by default. To expose it, set `AGENTPOT_HTTP_HOST` to a third distinct name, add it to your proxy and TLS certificate, and rerun `docker compose up -d --wait`.

For an [A2A agent](./lures.md#agent2agent-a2a), set `AGENTPOT_A2A_HOST` to its own hostname and follow the same steps. Forward the `A2A-Version` header to the decoy.

## 3. Connect one reverse proxy

Point both decoy DNS names at the VPS. Choose one example, replace the example names and adjust TLS settings. Load only the chosen file, not the entire `reverse-proxy/` directory. The separate `traefik-console.yaml` is for bare metal. Validate the configuration before reloading your proxy.

| Proxy     | Example                                      | Setup                                                                                      |
| --------- | -------------------------------------------- | ------------------------------------------------------------------------------------------ |
| nginx     | [nginx.conf](./reverse-proxy/nginx.conf)     | Include inside `http`, set the certificate paths and run `nginx -t`.                       |
| Caddy 2   | [Caddyfile](./reverse-proxy/Caddyfile)       | Add the site block. Caddy manages TLS. Run `caddy validate --config /etc/caddy/Caddyfile`. |
| Traefik 3 | [traefik.yaml](./reverse-proxy/traefik.yaml) | Load with the file provider. Match your HTTPS entry point and certificate resolver.        |

The examples assume the proxy receives Internet traffic directly. Preserve `Host` and **overwrite** `X-Real-IP` with the connection address. Traefik does this by default for untrusted connections. Leave `forwardedHeaders.insecure` off. Don't trust arbitrary client headers or enable upstream caching. If you have another proxy or CDN in front, configure its trusted addresses at the edge first.

Check proxy logs separately. Request URLs, headers and bodies can contain secrets even when AgentPot stores metadata only. Disable request dumps and review error logs, tracing and access log retention.

### If your proxy is another Docker container

For a proxy already using host networking, use the examples as written. Otherwise, set `AGENTPOT_PROXY_IP=172.30.81.3` in AgentPot's `.env` and rerun `docker compose up -d --wait`. Attach only the proxy to the existing edge bridge. Merge this into **the proxy's** Compose file, keeping its current networks:

```yaml
services:
  proxy: # Replace with the existing service name
    networks:
      default: {}
      agentpot_edge:
        ipv4_address: 172.30.81.3
networks:
  agentpot_edge:
    external: true
    name: agentpot_edge # <AgentPot Compose project name>_edge
```

Confirm the network name with `docker network ls`, then recreate the proxy service. Keep the upstream at `172.30.81.2:8081`. Never attach the proxy to the console network.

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

**Expected with the default lures:** `200`, `200`, `404`, `404`. The first two return JSON. Neither public host should ever show a login page. In **Events**, verify that the peer is your public IP, not the bridge address.

| Symptom                     | Check                                                                                        |
| --------------------------- | -------------------------------------------------------------------------------------------- |
| `403` from the decoy        | The connecting proxy must match `AGENTPOT_PROXY_IP` (host gateway `172.30.81.1` by default). |
| `400` on the models example | The proxy must send one literal IP in `X-Real-IP`.                                           |
| `421`                       | Check `Host` against the configured names.                                                   |
| `502` or timeout            | Check the upstream, Docker network and proxy's access to the bridge.                         |

## 5. Operate the deployment

- **Capture:** `metadata` omits prompts, message bodies and tool arguments. IPs, selected headers and protocol identifiers remain sensitive. Unknown paths and query strings are discarded, so you won't see a list of arbitrary URLs that scanners tried. See [what gets stored](./evidence.md#what-gets-stored).
- **Limits:** 64 KiB per body, 100 simultaneous connections, 120 requests per minute per IP and 600 total per minute. Configure additional traffic limits at the edge. The decoy's limits don't protect the proxy itself.
- **Storage:** The services share a local SQLite events volume. Only the console mounts the auth volume and receives the auth secret. Treat events, lure settings and reports as untrusted if the decoy is compromised. Monitor disk use and set a filesystem quota: [retention](./evidence.md#retention-and-deletion) doesn't cap total disk space.
- **Isolation:** Both containers run unprivileged with read-only root filesystems and no default Internet route. Internal bridges still allow access to host services on their gateways. Restrict those services with the host firewall.
- **Updates:** Back up `.env` and both volumes with the services stopped. After updating the checkout, run `AGENTPOT_COMMIT=$(git rev-parse HEAD) docker compose build --pull decoy` then `docker compose up -d --wait`. Use `docker compose stop` to pause both services. `docker compose down -v` deletes the databases.
- **Operator accounts:** [Create or list operators](#2-create-the-operator-account) on the VPS. To reset a password, run `docker compose exec console node src/cli/agentpot.ts reset-password --username demo`, replacing `demo` with the operator's username.
