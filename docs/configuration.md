# Configuration and accounts

These settings describe the local launcher. For a VPS, use the [Docker Compose deployment guide](./deployment.md).

[Back to AgentPot](../README.md) · [Quickstart](../README.md#quickstart)

The launcher reads `.env` in the repository root. Start with [`.env.example`](../.env.example), keep it private, and restart AgentPot after changing environment variables. Edits in the **Lures** and **Retention** screens take effect without a restart.

## Settings

| Variable              | Default                                | Purpose                                                                               |
| --------------------- | -------------------------------------- | ------------------------------------------------------------------------------------- |
| `BETTER_AUTH_SECRET`  | Required                               | Random secret of at least 32 characters. Generate one with `openssl rand -base64 32`. |
| `BETTER_AUTH_URL`     | `http://127.0.0.1:5173` in the example | Match the console URL, including its port.                                            |
| `AGENTPOT_SIGNUP`     | `on`                                   | Set to `off` to close `/signup`. First-run setup still works.                         |
| `AGENTPOT_CAPTURE`    | `content`                              | Initial capture mode. A mode saved in Retention takes precedence.                     |
| `AGENTPOT_LURES`      | `agent,openai,mcp`                     | Initial SQLite import only. See [Lure defaults](./lures.md#first-run-defaults).       |
| `AGENTPOT_DB`         | `data/events.sqlite`                   | Captures, conversations, experiments, lure configuration and custom personas.         |
| `AGENTPOT_AUTH_DB`    | `data/auth.sqlite`                     | Operator accounts and sign-in sessions.                                               |
| `AGENTPOT_DECOY_PORT` | `8081`                                 | Port shared by the decoys.                                                            |
| `PORT`                | `3000`                                 | Console port for `pnpm start`. Development uses `5173`.                               |

## Accounts and password recovery

Use `pnpm user:create` for the first operator and any additional accounts. **Every operator can read and delete shared captures.** Set `AGENTPOT_SIGNUP=off` to disable web signup. The CLI works with signup disabled.

For **Docker Compose**, set `BETTER_AUTH_URL` to the console's HTTPS origin and [configure its own proxy route](./deployment.md#3-configure-https-and-sign-in). Run `docker compose exec console npm run user:create` in the running stack. The HTTPS console waits for the first operator before serving browser requests.

For **local and bare-metal installs**, run the commands below from the checkout as the OS user running AgentPot. They read `.env` and use `AGENTPOT_AUTH_DB` (default `data/auth.sqlite`). Creation requires `BETTER_AUTH_SECRET`. The console can be running or stopped.

| Command                                    | What it does                                                                                               |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `pnpm user:create`                         | Prompts for a username and password. Pass `--username demo` to skip the username prompt.                   |
| `pnpm user:list`                           | Lists usernames in alphabetical order.                                                                     |
| `pnpm user:reset-password --username demo` | Sets a new password and signs out all sessions for `demo`. Omit `--username` if there's only one operator. |

Usernames allow 3–30 letters, numbers, dots or underscores and are case-insensitive. Enter the password twice (12–128 characters). The terminal hides it as you type. The older `pnpm agentpot reset-password` command still works.

For local development, `/setup` is also available until the first operator exists. After that, sign in at `/login`. If you see `/setup` after creating an operator, check that the CLI and console use the same working directory and `AGENTPOT_AUTH_DB`.

Better Auth runs schema migrations on first use. AgentPot stores passwords as Argon2id hashes. Session cookies are `HttpOnly` and `SameSite=Strict`. Selecting **Keep me signed in** extends the session to seven days. Otherwise it ends when you close the browser.

### Two-factor authentication and passkeys

Open **⋯ → Settings** next to your username. These settings apply only to your account.

- **Authenticator app:** Select **Set up authenticator**, enter your password, scan the QR code and verify the six-digit code. Save the single-use recovery codes somewhere safe. If you lose your phone, select **Use a recovery code** after entering your password. Replacing the codes invalidates the previous set.
- **Passkeys:** Sign in on the hostname you plan to use, then name and add a passkey within ten minutes of signing in. **Sign in with a passkey** uses device verification instead of a password and TOTP. You can register more than one device and remove individual passkeys. Use an HTTPS hostname or `localhost` in a supported browser. IP addresses such as `127.0.0.1` support TOTP but not passkeys.

Keep `BETTER_AUTH_SECRET` stable and back it up securely with the auth database. Better Auth uses it to protect authenticator secrets and recovery codes. Resetting a password does not disable two-factor authentication or remove registered passkeys.

### Sign-in limits

| Trigger                                     | Result                                                         |
| ------------------------------------------- | -------------------------------------------------------------- |
| 10 sign-in attempts from one IP in a minute | Further attempts wait until that minute expires.               |
| 5 failures for one username in 15 minutes   | Sign-in for that username pauses for 5 minutes across all IPs. |
| 10 failures from one IP in 15 minutes       | That IP cannot sign in to any account for 1 hour.              |

The login form shows the remaining wait. Blocked requests return `429` with `Retry-After`. They don't extend a ban. A correct password clears the username's failures only. Counters survive restarts in the auth database. These limits apply to password sign-ins, not existing sessions or decoy traffic.

Better Auth separately rate-limits its HTTP endpoints, including code verification and passkey requests. For an [HTTPS console](./bare-metal.md), configure the proxy to overwrite `X-Real-IP`. Users behind the same NAT share an IP limit.

## Troubleshoot a connection

| Symptom                                  | What to check                                                                                                                         |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Console login fails after changing ports | `BETTER_AUTH_URL` must match the browser URL exactly. Restart after editing `.env`.                                                   |
| **Heartbeat late**                       | The sidebar checks every 5 seconds. The last heartbeat is more than 15 seconds old. Check the decoy process and its terminal output.  |
| **Not listening** or connection refused  | Check that IPv6 loopback is available and the decoy port is free. Restart AgentPot. If you changed the port, update your clients too. |
| A request returns `404`                  | Check the method, path and enabled state in **Lures**. Editing `AGENTPOT_LURES` after setup has no effect.                            |

## How the processes share data

- **Hosts:** Keep the console on `127.0.0.1` and the decoys on `[::1]`. Browser cookies are scoped by host, not port.
- **Processes:** The launcher passes only decoy settings to the child process. The console stays open if the decoy exits.
- **Storage:** Both processes run as the same OS user and share the events database. Use a private data directory. At startup, AgentPot restricts database files and existing SQLite sidecars to their owner.

## Development and local builds

Use Node.js 26 and pnpm 12. Run commands from the repository root.

```sh
pnpm dev         # Start the console and decoys
pnpm check       # Lint and check formatting with Biome
pnpm typecheck   # Check TypeScript
pnpm test        # Run Vitest
pnpm build       # Build the console into dist/
```

To run the built console, stop the development server, set `BETTER_AUTH_URL=http://127.0.0.1:3000` in `.env` (adjust for a custom `PORT`), then run `pnpm start`. The decoys use the same port as in development.
