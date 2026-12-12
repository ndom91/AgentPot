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

On first run, every operator route redirects to `/setup`, which creates the
first account (username and a password of at least 12 characters). `/setup`
closes as soon as an account exists.

**Sign-up is open by default:** after setup, anyone who can reach the operator
interface can create another account at `/signup`, and every account can read
or delete all captured events. Set `AGENTPOT_SIGNUP=off` (in `.env` or the
environment) and restart to turn sign-up off; existing accounts keep working.

Once an account exists, unauthenticated requests redirect to `/login`. Passwords are stored
as Argon2id hashes. Better Auth stores the account and sessions in
`data/auth.sqlite` by default, separate from the event database. Set
`AGENTPOT_AUTH_DB` to change the path. Auth schema migrations run on first use.

Sign-in pauses for five minutes after five failed attempts for a username or ten
from one client address. These counters live in memory and reset when the
operator server restarts. Session cookies are httpOnly and `SameSite=Strict`;
"keep me signed in" makes the session last seven days, otherwise it ends when
the browser closes.

To reset a forgotten password, run this on the machine hosting AgentPot. It
prompts for a new password and signs out every session:

```sh
pnpm agentpot reset-password
# With more than one account:
pnpm agentpot reset-password --username <name>
```

Authentication does not make the operator interface safe for an untrusted
network.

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
request handler are not recorded. New HTTP request events and their logical
interaction events share a request ID and each count toward retention. Older
events may lack request metadata or a request ID.

Events are deleted after seven days during startup, hourly, and on new events,
and limited to the most recent 10,000 rows. Individual strings are limited to
4,096 characters and serialized evidence to 8,192 characters; truncation is
marked. These limits do not bound the physical SQLite file size, and deletion
does not guarantee secure erasure from the database, WAL, filesystem or backups.
Network source addresses are the directly connected peer; proxy headers are not
trusted. Visitor-reported details are unverified claims.

The Retention page shows the current limits and capture mode. Under **Delete
now**, any signed-in account can delete all retained events for everyone.
Above 100 events, type the count to confirm. If events change before deletion,
review the refreshed count and confirm again. Capture continues after deletion.

The Events list filters and pages across the retained store. Captured evidence
is loaded when a row is opened. The Events pane previews related messages on
the current page. Sessions groups retained HTTP agent messages by conversation
ID and shows their history oldest first, 50 messages at a time. Activity times
and counts reflect retained messages only. MCP requests and OpenAI completions
remain in Events. Search Sessions by all or part of a conversation ID or peer
address. Matching any peer returns the full session. Message events and their
associated HTTP requests link directly to the retained conversation.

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
