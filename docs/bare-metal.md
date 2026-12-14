# Bare metal and the HTTPS console

Run the production build as an unprivileged user on a dedicated Linux host. Only the reverse proxy should listen publicly. AgentPot has **two separate listeners**:

| Public hostname                                  | Same-host upstream      | [Remote proxy](#remote-proxy) example | Cookies  |
| ------------------------------------------------ | ----------------------- | ------------------------------------- | -------- |
| `agentpot.example.com` (console)                 | `http://127.0.0.1:3000` | `http://10.0.0.20:3001`               | Preserve |
| `llm.example.com` and `mcp.example.com` (decoys) | `http://[::1]:8081`     | `http://10.0.0.20:8081`               | Strip    |

**Port 3000 already in use?** Set `PORT=3001` in `.env`, replace `3000` with `3001` in the loopback URLs and console upstream below, then restart. Keep the public `BETTER_AUTH_URL` unchanged if HTTPS still uses port 443.

## 1. Create your account privately

On the VPS, [prepare the checkout](../README.md#prepare-the-checkout) with Node.js 26 and pnpm 12. Set `BETTER_AUTH_URL` to the final console URL, such as `https://agentpot.example.com`. You can create the first operator before the console or proxy is running.

Run these commands as the OS user that will run AgentPot. Skip `pnpm user:create` if you already have an account. Check that `pnpm user:list` shows your username.

```sh
pnpm build
pnpm user:create
pnpm user:list
```

Keep the same working directory, secret and database paths. If you switch to a service user, [transfer ownership of the data directory](#5-run-at-boot-with-systemd). See [account management](configuration.md#accounts-and-password-recovery) for additional operators and password resets.

## 2. Configure public hostnames

Replace the example names with your DNS names. Edit the existing entries in `.env` rather than adding duplicates.

```dotenv
BETTER_AUTH_URL=https://agentpot.example.com
AGENTPOT_SIGNUP=off
AGENTPOT_CAPTURE=metadata
AGENTPOT_PROXY_IP=::1
AGENTPOT_OPENAI_HOST=llm.example.com
AGENTPOT_MCP_HOST=mcp.example.com
# Optional, for an A2A lure:
# AGENTPOT_A2A_HOST=a2a.example.com
```

`AGENTPOT_PROXY_IP` is the proxy's connection address **at the decoy**, not your workstation's IP. Omit the proxy IP and decoy hostnames if you only want the console. To keep the console on loopback, set `BETTER_AUTH_URL=http://127.0.0.1:3000` and skip the console proxy.

**Behind Cloudflare proxied DNS?** Add `AGENTPOT_TRUST_CLOUDFLARE=1` to `.env` and restart. The decoy logs `Taking visitor addresses from CF-Connecting-IP` on startup. See [Behind Cloudflare](./deployment.md#3-configure-https-and-sign-in) for how it decides.

**Customer Support shows “Unpublished”?** HTTP lures need their own hostname. Add `AGENTPOT_HTTP_HOST=agent.example.com` to `.env`, create the DNS record and include the name in the decoy proxy rule and TLS certificate. Restart AgentPot and reload the proxy. The sidebar and lure URLs come from this configuration. Verify the default HTTP lure with `curl https://agent.example.com/.well-known/agent-support.json`.

**A2A:** Create an [A2A lure](./lures.md#agent2agent-a2a), set `AGENTPOT_A2A_HOST` and add that distinct hostname to DNS, the decoy proxy rule and TLS certificate. Forward `A2A-Version` unchanged. Restart AgentPot and reload the proxy. Verify `https://a2a.example.com/.well-known/agent-card.json` advertises the public HTTPS endpoint.

| `AGENTPOT_CAPTURE` | New captures                                                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `metadata`         | Peer IPs and their country, selected headers, request and protocol details. No message bodies or tool arguments. |
| `content`          | Also stores selected prompts, messages, tool arguments and replies. Free text can contain secrets.               |

Set the mode explicitly when proxying decoys. Restart after editing `.env`. [Earlier captures](./evidence.md#what-gets-stored) stay intact.

## 3. Route HTTPS

Create DNS records and configure TLS for each hostname. Give the console its **own** proxy rule. Restrict it to your IP or an identity-aware access gateway. Never apply the decoy rules that strip cookies to the console.

### Traefik 3

1. Copy [traefik.yaml](./reverse-proxy/traefik.yaml) for the decoys. Change the Compose upstream to the decoy address from the table above.
2. For a public HTTPS console, also copy [traefik-console.yaml](./reverse-proxy/traefik-console.yaml). Set its upstream to the console address and replace `192.0.2.10/32` with your workstation's public IP. The example denies other clients.
3. Match the hostnames, `websecure` entry point and `letsencrypt` resolver to your deployment. Keep `passHostHeader: true` and `forwardedHeaders.insecure` off. These examples assume Traefik receives Internet traffic directly.
4. Load the two files with the directory file provider. If you use one `services.yml`, merge the named entries under the existing `http.routers`, `http.middlewares` and `http.services` keys. Don't paste a second `http:` block.

**Keep `agentpot-decoy-strip-credentials` (formerly `agentpot-headers`) off the console router.** It removes the browser's `Cookie` header, so even a successful login sends you back to the sign-in form.

### Caddy or nginx

For the decoys, use the [Caddyfile](./reverse-proxy/Caddyfile) or [nginx.conf](./reverse-proxy/nginx.conf) with the decoy upstream from the table above. For the console, add a separate block. Replace `192.0.2.10` with your workstation's public IP.

**Caddy:**

```caddyfile
agentpot.example.com {
    @outside not remote_ip 192.0.2.10
    respond @outside 403
    reverse_proxy 127.0.0.1:3000 {
        header_up X-Real-IP {http.request.remote.host}
    }
}
```

Equivalent nginx directives inside a dedicated TLS server block:

```nginx
server_name agentpot.example.com;
allow 192.0.2.10;
deny all;
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_cache off;
}
```

### Remote proxy

This example uses `10.0.0.0/24`, with AgentPot at `10.0.0.20` and a reverse proxy at `10.0.0.10`. Replace both addresses with your own. Keep the HTTPS URL and decoy names from step 2 and add these settings to `.env`:

```dotenv
PORT=3001
AGENTPOT_BIND_IP=10.0.0.20
AGENTPOT_PROXY_IP=10.0.0.10
```

Use the proxy's source IP as seen by AgentPot. On the proxy host, run `ip route get 10.0.0.20` and look for `src`. A containerized proxy may use a different address due to routing or NAT. Both addresses must be distinct private IPv4 addresses. Without an HTTPS `BETTER_AUTH_URL`, the console stays on loopback.

Use `http://10.0.0.20:3001` for the console service and `http://10.0.0.20:8081` for the decoy service. Keep the routers separate: the decoy middleware strips cookies. Use a trusted private network for these HTTP connections. Restrict both ports to the proxy at the firewall; systemd IP filtering may be unavailable in an LXC.

In the unit below, keep `IPAddressDeny=any` and `IPAddressAllow=localhost`. Allow only the **proxy's** address, not the entire subnet:

```ini
[Service]
IPAddressAllow=10.0.0.10/32
```

Apply this change when [installing the unit](#5-run-at-boot-with-systemd). If it's already installed, run `sudo systemctl daemon-reload` and `sudo systemctl restart agentpot`.

## 4. Verify

Start AgentPot with `pnpm start` **or** systemd, then reload the proxy. Check the listeners on the AgentPot host (adjust the ports to match your settings):

```sh
sudo ss -ltnp '( sport = :3001 or sport = :8081 )'
```

Sign in at your HTTPS URL with the operator you created in step 1, then refresh `/`. You should still see Overview. Run the [decoy checks](./deployment.md#4-verify-the-boundary) to verify neither public decoy serves the login page.

### Troubleshooting

| Symptom                                                   | What to check                                                                                                                                                                        |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| HTTPS startup refuses signup or reports no operator       | Set `AGENTPOT_SIGNUP=off`. [Create the first account](#1-create-your-account-privately). If it exists, check the service's working directory, `AGENTPOT_AUTH_DB` and file ownership. |
| Console shows `{"error":"Unknown host"}`                  | The console hostname reached the decoy. Point the console service at `PORT` (default `3000`), not `8081`.                                                                            |
| Successful sign-in followed by `307` to `/login?next=%2F` | Check that the console preserves both request `Cookie` and response `Set-Cookie`. Remove decoy middleware from the console router. A redirect before signing in is normal.           |
| `403`                                                     | Check the console allowlist against your workstation's public IP. For a remote proxy, check `AGENTPOT_PROXY_IP` against the proxy's source IP at the server.                         |
| `400` or `421` on the console                             | Preserve `Host`, forward `X-Forwarded-Proto: https` and overwrite `X-Real-IP` with one client IP. Check `BETTER_AUTH_URL` against the browser origin.                                |
| `502` or timeout                                          | Check the listener address and port, firewall and systemd `IPAddressAllow`. A remote proxy cannot use the server's loopback address.                                                 |

For a login loop, use the browser's Network tab. Check for `Set-Cookie` on the sign-in POST and `Cookie` on the next request to `/`. If both are present, verify the proxy forwards the cookie. Don't share cookie values or session tokens.

## 5. Run at boot with systemd

The [example unit](./systemd/agentpot.service) runs the built app directly with Node.js 26. It assumes `/opt/agentpot` is the checkout and `/usr/bin/node` is a system-wide installation. Check `command -v node` and `node --version`. Adjust the unit if needed. Home directories are inaccessible to the service.

Stop the foreground `pnpm start` first. From the repository root, create a service user if needed and grant it access to the existing databases and `.env`:

```sh
id agentpot || sudo useradd --system --user-group --home-dir /nonexistent --shell /usr/sbin/nologin agentpot
sudo install -d -m 0700 -o agentpot -g agentpot /opt/agentpot/data
sudo chown -R agentpot:agentpot /opt/agentpot/data
sudo chown root:agentpot /opt/agentpot/.env
sudo chmod 0640 /opt/agentpot/.env
sudo install -m 0644 docs/systemd/agentpot.service /etc/systemd/system/agentpot.service
sudo systemctl daemon-reload
sudo systemctl enable --now agentpot
sudo systemctl status agentpot
```

The service needs read access to the code, `node_modules` and `dist`. Only `data/` is writable in the checkout. If you use custom SQLite paths, adjust `ReadWritePaths` for their parent directories, including SQLite sidecars. Use a stable system Node.js 26 executable, not an `fnm_multishells` path under `/run/user/` that disappears when a shell exits.

The launcher reads `.env` at startup. `AGENTPOT_RESTART_ON_DECOY_EXIT=1` makes it exit on a decoy failure so systemd restarts both processes. Check logs with `sudo journalctl -u agentpot -n 50 --no-pager`. After editing `.env`, run `sudo systemctl restart agentpot`. After code updates, run `pnpm install --frozen-lockfile` and `pnpm build` as the deployment user before restarting.

Bare-metal `pnpm start` runs both processes under the same OS user. Unlike Compose, it does not isolate the auth database with a separate volume. Keep the data directory private and restrict egress at the host.
