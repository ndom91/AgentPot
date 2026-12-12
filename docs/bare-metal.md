# Bare metal and the HTTPS console

Run the production build as an unprivileged user on a dedicated Linux host. By default, the console listens on `127.0.0.1:3000` and the decoy on `[::1]:8081`. For a proxy on another machine, see [remote proxy](#remote-proxy). Only the proxy should listen publicly.

**Port 3000 already in use?** Set `PORT=3001` in `.env`, replace `3000` with `3001` in the loopback URLs, SSH tunnel and console upstream below, then restart. Keep the public `BETTER_AUTH_URL` unchanged if HTTPS still uses port 443.

## 1. Create your account privately

If you already created an operator account, skip to step 2. Otherwise, follow the [local setup](../README.md#quickstart) through secret generation. Set these values in `.env`, keeping your generated `BETTER_AUTH_SECRET`:

```dotenv
BETTER_AUTH_URL=http://127.0.0.1:3000
AGENTPOT_SIGNUP=off
AGENTPOT_CAPTURE=metadata
```

Run `pnpm build` then `pnpm start` on the VPS. Both databases migrate automatically. On your workstation, run:

```sh
ssh -N -L 127.0.0.1:3000:127.0.0.1:3000 user@vps
```

Create your operator at [http://127.0.0.1:3000/setup](http://127.0.0.1:3000/setup). Stop AgentPot before changing the URL. Keep the same user, working directory, secret and database paths.

## 2. Configure public hostnames

Replace the example names with your DNS names. Edit the existing entries in `.env` rather than adding duplicates.

```dotenv
BETTER_AUTH_URL=https://agentpot.example.com
AGENTPOT_SIGNUP=off
AGENTPOT_CAPTURE=metadata
AGENTPOT_PROXY_IP=::1
AGENTPOT_OPENAI_HOST=llm.example.com
AGENTPOT_MCP_HOST=mcp.example.com
```

`AGENTPOT_PROXY_IP` is the proxy's connection address **at the decoy**, not your workstation's IP. Omit the last three settings if you only want the console. To leave the console private, keep the loopback `BETTER_AUTH_URL` and skip the console proxy.

| `AGENTPOT_CAPTURE` | New captures                                                                                       |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| `metadata`         | Peer IPs, selected headers, request and protocol details. No message bodies or tool arguments.     |
| `content`          | Also stores selected prompts, messages, tool arguments and replies. Free text can contain secrets. |

Set the mode explicitly when proxying decoys. Restart after editing `.env`. [Earlier captures](./evidence.md#what-gets-stored) stay intact.

## 3. Route HTTPS

Create DNS records and configure TLS for each hostname. Give the console its **own** proxy rule. Restrict it to your IP or an identity-aware access gateway. Never apply the decoy rules that strip cookies to the console.

Example Caddyfile (replace `192.0.2.10` with your workstation's public IP):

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

For Traefik on the host, create a separate HTTPS router for the console with `ipAllowList`, `passHostHeader: true` and service URL `http://127.0.0.1:3000`. Keep forwarded headers from untrusted clients disabled. All examples assume a direct Internet connection to the proxy.

For the **decoys**, use the [nginx](./reverse-proxy/nginx.conf), [Caddy](./reverse-proxy/Caddyfile) or [Traefik](./reverse-proxy/traefik.yaml) example. Change `172.30.81.2:8081` to `[::1]:8081` and replace the example names. Preserve `Host` and overwrite `X-Real-IP` on both upstreams.

### Remote proxy

For example, AgentPot runs in a Proxmox LXC at `10.0.22.64` and Traefik runs on the host. Finish the loopback account setup first. Keep the HTTPS URL and decoy names from step 2. Add or replace these settings in `.env`:

```dotenv
PORT=3001
AGENTPOT_BIND_IP=10.0.22.64
AGENTPOT_PROXY_IP=10.0.22.1
```

**Replace `10.0.22.1` with Traefik's source IP as seen by the LXC.** For host networking, check `ip route get 10.0.22.64` on Proxmox and look for `src`. A containerized proxy may use a different address due to routing or NAT. Both addresses must be distinct private IPv4 addresses. Without an HTTPS `BETTER_AUTH_URL`, the console stays on loopback.

Use `http://10.0.22.64:3001` for the console service and `http://10.0.22.64:8081` for the decoy service. Keep the routers separate: the decoy middleware strips cookies. Use a trusted private network for these HTTP connections. Restrict both ports to the proxy at the Proxmox firewall; systemd IP filtering may be unavailable in an LXC.

In the unit below, keep `IPAddressDeny=any` and `IPAddressAllow=localhost`. Add a second allow rule for the **proxy**, not the LXC:

```ini
[Service]
IPAddressAllow=10.0.22.1/32
```

After editing the unit, run `sudo systemctl daemon-reload` and `sudo systemctl restart agentpot`. Check `sudo ss -ltnp '( sport = :3001 or sport = :8081 )'` in the LXC. Both listeners should show `10.0.22.64`. A `403` from AgentPot with valid proxy headers usually means the connecting address doesn't match `AGENTPOT_PROXY_IP`.

## 4. Verify

Run `pnpm start` and reload the proxy. The HTTPS console refuses to start with signup enabled or an empty account database. Sign in at your configured HTTPS URL; loopback cookies don't transfer. Check that the public decoy hosts never return the login page using the [boundary checks](./deployment.md#4-verify-the-boundary).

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
