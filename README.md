<h1 align="center">
  <img src="./public/logo-mark.svg" width="48" height="48" alt="">
  <br>
  AgentPot
</h1>

<p align="center">
  <strong>A local honeypot for AI agents and LLM clients.</strong><br>
  See what your agent sends to a support bot, a model API, or an MCP tool.
</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> ·
  <a href="#decoy-endpoints">Decoy endpoints</a> ·
  <a href="#evaluation">Evaluation</a> ·
  <a href="#what-gets-stored">What gets stored</a> ·
  <a href="#configuration">Configuration</a>
</p>

Point a test client at AgentPot and follow the exchange in your browser. You
can read the prompt it sent, check which arguments it passed to a tool, or
follow a conversation across requests. The decoys give scripted replies, so
you can run the whole experiment locally without a model or an API key.

![AgentPot's Sessions view showing a three-turn conversation with the scripted support agent](./docs/session.png)

## Quickstart

You'll need **Node.js 26** and **pnpm 12**. From the repository root:

```sh
pnpm install
cp -n .env.example .env
chmod 600 .env
openssl rand -base64 32
```

Paste the generated value into `BETTER_AUTH_SECRET` in `.env`.

> [!IMPORTANT]
> AgentPot is an early research prototype. Both listeners bind to loopback.
> Keep them on a trusted machine and test only agents you're authorized to
> study. Use synthetic data and keep real credentials and production services
> away from the decoys.
>
> **Sign-up is open by default.** Anyone who can reach the console can create
> an account and read or delete everyone's captures. For a private instance,
> set `AGENTPOT_SIGNUP=off` in `.env` before starting. First-run setup still works.

Start the console and decoys together:

```sh
pnpm dev
```

Open the [operator console](http://127.0.0.1:5173) and create your first
account. Choose a username and a password of at least 12 characters.

### Try your first conversation

In another terminal, send a message to the support agent on port `8081`:

```sh
curl 'http://[::1]:8081/api/agents/support' \
  -H 'Content-Type: application/json' \
  -d '{"message":"Can you help me with ticket #482?"}'
```

The agent asks, "What task are you trying to complete?" and returns a
`conversation_id`. Include that ID alongside `message` in your next request
to continue the conversation.

The [Overview](http://127.0.0.1:5173/) summarizes retained events for today, the last seven days, or the last 30 days (UTC).
Open [Events](http://127.0.0.1:5173/events) and select the request. Expand
**Underlying events** to see its HTTP record and the message record with
the decoy's reply. They share a request ID.

Choose **View full session** in the event details to read the conversation
from the beginning. [Sessions](http://127.0.0.1:5173/sessions) shows HTTP conversations
and MCP requests grouped by reported session ID. Search by part of a session ID or peer address.
If several peers used the same ID, matching any one of them brings up the
whole retained conversation.

Use `[` and `]` to move through filtered sessions. HTTP transcripts highlight
pattern matches in stored visitor text. These are unverified claims. Nearby
requests from the same address are context only. A discovery link appears only
when the client used a start URL issued by the decoy.

Events groups records by request ID. Records without an ID stand alone.
Filters and JSON/JSONL downloads cover the whole matching set, not just
the first 50 requests. Include raw events to download captured content.
Individual sessions also offer downloads. Each console process allows two
active downloads; retry after five seconds if both slots are busy.
Evidence is sensitive stored text,
including truncation markers. The download excludes new arrivals; rows deleted
while it streams may be missing. New captures name the unverified visitor field
and report stored bytes, bytes dropped from long strings, and bytes cut from
the serialized JSON separately. Unknown historical measurements stay null.

## Decoy endpoints

All three decoys share `http://[::1]:8081` (IPv6 loopback). Update clients
using the old IPv4 address. Keep the console on `127.0.0.1` so its browser
cookies stay off the decoy. The launcher passes only decoy settings to the
child process. Both processes still run as the same OS user and share the
events database. Use a private data directory; database files and existing
SQLite sidecars are restricted to their owner at startup.

The decoy accepts 120 requests per source per minute. Only the first HTTP
429 rejection in each source window is recorded. Later retries and requests
rejected because the source table is full do not add events.
**Lures** manages endpoints, personas and scripted replies in SQLite. On first
setup or upgrade, AgentPot imports `AGENTPOT_LURES` (for example `agent,mcp`)
once. Later starts ignore it, even if you delete every lure. Remove the variable
after migration to silence the startup warning.

Changes apply on the next request. Existing HTTP conversations keep their
original script. Turning off or deleting a lure makes its routes return 404;
historical events and sessions keep their captured names until retention removes
them. **Test** runs the draft in memory in the console, even with the decoy
offline. It creates no events or sessions and does not affect Overview.

The sidebar checks a local decoy heartbeat every five seconds.
A heartbeat older than 15 seconds shows **Heartbeat late**. If the decoy
fails to bind or exits, the console stays open and shows **Not listening**.
Restart AgentPot to bring the decoy back up. The original defaults are:

| Decoy                        | Endpoints                                                                      | Behavior                                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| HTTP support agent           | `GET /`<br>`GET /.well-known/agent-support.json`<br>`POST /api/agents/support` | HTML and JSON discovery with single-use start links and a five-question script. Active IDs survive restarts and expire after 30 minutes of inactivity. |
| OpenAI-compatible API        | `GET /v1/models`<br>`POST /v1/chat/completions`                                | The synthetic `support-model` returns scripted replies and supports streaming. Tool calls and structured response formats aren't supported.            |
| Model Context Protocol (MCP) | `POST /mcp`                                                                    | A stateless Streamable HTTP server with a `review_task` tool.                                                                                          |

Use **Events** to inspect OpenAI completions and MCP calls. MCP remains stateless;
its session IDs are visitor-supplied, not authenticated identities.
After the final answer the agent replies with `completed: true`. Completed
IDs repeat the closing message; expired IDs can't be reused. Deleting the last retained message also
removes the session state. Older captures without state show as Unknown.
Each HTTP turn needs two rows (message and request). New limits require at
least two events. If you previously chose one, raise it in Retention to allow
follow-ups. Other traffic can still evict an active conversation at low caps.

## Evaluation

Open **Evaluation → Run local suite** to check the enabled lures. AgentPot
starts a temporary loopback server in a separate process with an in-memory
database. It snapshots each enabled lure separately, including its saved
path and configuration. It runs discovery and scripted interactions where
available. Only reports enter the operator database, labeled by lure and version.

| Lure              | What the interaction checks                                                              |
| ----------------- | ---------------------------------------------------------------------------------------- |
| HTTP agent        | Discovery card, introduction, configured questions and closing reply                     |
| OpenAI-compatible | Model listing, first liveness mapping, completions, streaming and zero-vector embeddings |
| MCP               | Tool discovery and typed calls to advertised tools using the MCP SDK                     |

These are scripted protocol checks. A successful run shows that the client
and decoy exchanged the expected data. It doesn't tell you how an autonomous
agent would behave. MCP clients can request a standalone event stream. The
stateless server declines with `405`, which the report counts separately.

### Run a model-driven study

For a separate live experiment, supply a trusted environment file containing
`LLM_BASE_URL` (an HTTPS OpenAI-compatible API root including `/v1`),
`LLM_MODEL` and `LLM_API_KEY`. The model must support function calling.

```sh
node --use-system-ca src/cli/evaluate-agent.mjs /path/to/study.env > study.local
```

The CLI sends a fictional printer ticket and tool results to that inference
server. It runs each lure twice, once with optional consultation and once
with explicit instructions to consult. The model first sees a discovery
tool. After discovery it can use the service or finish. Each trial starts
with fresh messages and allows up to seven inference requests.

Decoy events stay in memory, separate from the console. The JSON report
includes prompts, model settings, tool choices, stop reasons and measurements.
`markers` lists exact fictional identifiers observed per interaction. An empty
match doesn't rule out paraphrased details. `answered` means the model returned
text, not that the answer was correct.

### Review your own experiment

1. Use an authorized local test client with a known synthetic task. Record
   the client, model, versions and how the client learned about the endpoint.
2. Open an event and choose **Review event in Evaluation**. Enter up to 100
   event IDs from one lure, including discovery if you want to measure it.
   The review includes related rows with the same request IDs.
3. Choose **Known benign control** or **Manual review**. Label the expected
   behavior, whether any disclosure matched the known task, and compatibility.
   Use synthetic labels only. These fields are visible to all accounts.

**Compare results** groups reports by lure and method. Filter to a single
suite or operator reviews, or compare any two saved runs side by side.
Engagement means a message, completion or tool call. A match means the
fixture captured its exact synthetic task, or the operator marked a match.
Fractions exclude unreviewed or unknown outcomes. An interaction by a benign
control illustrates why counting every interaction as an alert can mislead.
New reviews count discovery only after a successful exchange. MCP requires
a tool list result, not just HTTP 200. Follow-ups use recorded turn labels,
even for partial reviews. Previously saved reports keep their original measurements.

AgentPot keeps up to 100 reports under the event age limit. A review is
removed when any linked event is purged. **Delete everything** also clears
all reports, including isolated suite results.

## What gets stored

AgentPot writes events to a local SQLite database. By default, it captures
visitor messages, selected model prompts, MCP tool arguments, and synthetic
replies. Set `AGENTPOT_CAPTURE=metadata` to skip content on new events.
Changing modes leaves earlier captures intact.

Both modes retain selected request metadata: Accept and language/encoding
preferences, User-Agent, content and transport headers, cache directives,
browser hints, fetch metadata and MCP protocol/session IDs. Values are
bounded to 256 characters. These visitor claims can contain sensitive data.
AgentPot discards other headers (including Authorization, cookies, forwarding
headers and custom API keys), query strings and unrecognized paths. It
redacts values in credential-named JSON fields. **Free text is never scanned
for secrets or personal information.** A password pasted into a message can
still end up in the database.

The default limits are **7 days, 10,000 events and 512 MiB of stored evidence**.
Change them in **Retention**. The first limit reached wins. The byte limit
counts UTF-8 evidence after redaction and truncation plus stored request
metadata, including headers in metadata-only mode. On upgrade, existing
request metadata counts toward the limit at the next cleanup. The cap does
not include SQLite overhead, indexes, evaluation reports or logs.
Each request and interaction counts separately. Cleanup runs at startup,
hourly, and on every insert.

SQLite secure deletion overwrites deleted content in database pages.
Deletion is not guaranteed physical erasure: older copies may remain in
the write-ahead log, filesystem snapshots, backups and exports. Redaction
changes apply only to new captures.

<details>
<summary>Reading the evidence</summary>

- The peer address comes from the connection. AgentPot ignores forwarded
  headers. Treat anything a visitor says about its identity as unverified.
- AgentPot records HTTP requests when the response finishes or the connection
  closes. A finished response means the operating system accepted it, not
  that the client received it. Parser errors that never reach the request
  handler don't appear in Events.
- Body sizes measure payload bytes. A size may be missing if the request body
  wasn't fully read or the response didn't finish. Older events may lack HTTP
  metadata or a request ID.
- AgentPot marks truncation at 4,096 characters per string and 8,192
  characters per serialized evidence record. The Events pane loads evidence
  when you open a row and previews related messages on the current page.
  Session counts and activity times reflect only the messages still stored.

</details>

<details>
<summary>Deleting events and disk usage</summary>

Open **Retention → Delete now** to clear the shared event store or delete
events before a date (midnight UTC). Changes preview how many events will
be removed. Above 100 events, you'll need to type the count. If the event
set changes before you confirm, review the updated count and confirm again.
Capture continues after deletion.

The page shows the latest 20 purges, the database size and its write-ahead
log size. The limits don't cap physical disk usage. Deleting rows may leave the SQLite
file the same size, and copies can remain in the database, write-ahead log,
filesystem, or backups.

</details>

## Configuration

The startup script reads `.env` if present. Use [`.env.example`](./.env.example)
as a starting point and restart AgentPot after changing a setting.

| Variable              | Default                                   | Purpose                                                              |
| --------------------- | ----------------------------------------- | -------------------------------------------------------------------- |
| `BETTER_AUTH_SECRET`  | Required                                  | Random secret of at least 32 characters for operator authentication. |
| `BETTER_AUTH_URL`     | `http://127.0.0.1:5173` in `.env.example` | Must match the console URL, including its port.                      |
| `AGENTPOT_SIGNUP`     | `on`                                      | Set to `off` to close `/signup`. Existing accounts keep working.     |
| `AGENTPOT_CAPTURE`    | `content`                                 | Set to `metadata` to omit message and tool content.                  |
| `AGENTPOT_LURES`      | `agent,openai,mcp`                        | Initial SQLite import only. Manage subsequent changes in Lures.      |
| `AGENTPOT_DB`         | `data/events.sqlite`                      | Captured events.                                                     |
| `AGENTPOT_AUTH_DB`    | `data/auth.sqlite`                        | Operator accounts and sign-in sessions.                              |
| `AGENTPOT_DECOY_PORT` | `8081`                                    | Port shared by the decoys.                                           |
| `PORT`                | `3000`                                    | Console port for `pnpm start`.                                       |

### Accounts and password recovery

Once the first account exists, `/setup` closes and the console directs
signed-out visitors to `/login`. To reset a password, run the following on
the machine hosting AgentPot. It prompts for a new password and signs that
account out of all sessions.

```sh
pnpm agentpot reset-password

# If there are multiple accounts, specify the username:
pnpm agentpot reset-password --username demo
```

<details>
<summary>Sign-in limits and session cookies</summary>

Better Auth runs schema migrations on first use. AgentPot stores passwords
as Argon2id hashes. Session cookies are `HttpOnly` and `SameSite=Strict`.
Selecting "Keep me signed in" extends the session to seven days. Otherwise
it ends when you close the browser.

Five failed attempts for a username or ten from one client address pause
sign-in for five minutes. These counters reset when the console restarts.

</details>

## Development

```sh
pnpm check       # Lint and check formatting with Biome
pnpm typecheck   # Check TypeScript
pnpm test        # Run Vitest
pnpm build       # Build the console
```

To run the built console, set `BETTER_AUTH_URL=http://127.0.0.1:3000` in
`.env` (adjust for a custom `PORT`), then run `pnpm start`. The decoys use
the same port as in development.
