# AgentPot

AgentPot is an early-stage local research prototype for exploring AI-agent and
LLM-service honeypots. It is not security-hardened for internet or network exposure.

## Development

Requires Node.js 26 and pnpm 12.

```sh
cp .env.example .env
# Set BETTER_AUTH_SECRET to a random secret, e.g. output of: openssl rand -base64 32
pnpm install
pnpm dev
```

`BETTER_AUTH_URL` must match the operator URL (including port); the example is
for development. For `pnpm start`, set it to `http://127.0.0.1:3000` unless
you change the production port. The startup script loads `.env` if present.

Open `/register` to create an account with an email, username and password;
subsequent sign-in uses username and password. Better Auth stores users and
sessions in `data/auth.sqlite` by default, separate from the event database.
Set `AGENTPOT_AUTH_DB` to change the path. Auth schema migrations run on first
use. No email verification or password reset is configured.

**Registration is open:** anyone who can reach the operator interface can
create an account and read or delete all captured events. Authentication does
not make this configuration safe for an untrusted network.

The operator interface runs at http://127.0.0.1:5173. A separate decoy listener
runs at http://127.0.0.1:8081. `pnpm start` runs the built operator interface on
http://127.0.0.1:3000 and the same decoy listener.

The decoy provides:

- `GET /` and `POST /api/agents/support`: a fictional scripted support agent.
  POST a JSON object with an optional `message`; reuse the returned
  `conversation_id` for subsequent turns.
- `GET /v1/models` and `POST /v1/chat/completions`: a limited OpenAI-compatible
  service with a synthetic `support-model` and static responses. Streaming is
  supported; tool calls and structured response formats are not.
- `POST /mcp`: a stateless streamable HTTP MCP service with a synthetic
  `review_task` tool.

Events are stored in `data/events.sqlite` by default. Set `AGENTPOT_DB` to
choose another local path or `AGENTPOT_DECOY_PORT` to change the decoy port.
The event store captures bounded visitor messages, selected model prompts, MCP
tool arguments, and synthetic responses. Credential-named fields in structured
JSON are redacted; HTTP headers and query strings are not stored. **Free text is
not scanned for credentials or personal information.** It may contain secrets:
use synthetic test data and treat the database as sensitive. Redaction is not
a guarantee that the stored content is safe. Set `AGENTPOT_CAPTURE=metadata`
before starting to disable content capture.

The decoy also records a separate HTTP request event when a response finishes or
the connection closes. Known route paths are recorded without query strings;
unmatched paths are not stored. Body sizes are measured payload bytes, not wire
bytes, and are unavailable when the body was not fully read or the response
did not finish. A finished response was handed to the operating system, not
necessarily received by the client. HTTP parser failures that never reach the
request handler are not recorded. Older events have unknown request metadata.
Logical interaction events and HTTP request events each count toward retention.

Events are deleted after seven days during startup, hourly, and on new events,
and limited to the most recent 10,000 rows. Individual strings are limited to
4,096 characters and serialized evidence to 8,192 characters; truncation is
marked. These limits do not bound the physical SQLite file size, and deletion
does not guarantee secure erasure from the database, WAL, filesystem or backups.
Network source addresses are the directly connected peer; proxy headers are not
trusted. Visitor-reported details are unverified claims. Event deletion is not
currently exposed in the operator interface; the Retention page is planned.
The Events list filters and pages across the retained store. Conversation
details currently show related events on the selected page only.

Both listeners bind to loopback. Loopback is not a substitute for authentication
or isolation. Run only on a
trusted machine with authorized test agents; do not expose either listener to
untrusted networks. Never place real secrets or production services behind
the decoy.

```sh
pnpm check       # Biome lint and formatting
pnpm typecheck   # TypeScript
pnpm test        # Vitest
pnpm build       # Production build
pnpm start       # Run the production build
```
