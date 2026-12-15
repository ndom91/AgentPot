# Events, sessions and retention

[Back to AgentPot](../README.md) · [Lures](./lures.md) · [Experiments](./evaluation.md)

## Follow a request

Events hides HTTP `404` requests by default. Check **404** in **Status** to include them, or choose **only** beside it to see just those requests. Search within Lure, Method or Status to narrow the options; **all** and **none** apply to the visible matches. **Clear** restores the defaults. Exports follow the current filters.

1. Send a [sample request](./lures.md#send-a-request) to a live lure. **Test** mode doesn't record traffic.
2. In **Events**, select the request and expand **Underlying events**.
3. For a conversation, choose **View full session** to read the retained turns.

**Why are there two events for one request?** A support agent turn normally creates an HTTP record and a message record with the decoy's reply. Events groups records by request ID. Records without an ID stand alone.

## Find a session

**Sessions** groups HTTP turns by conversation ID and MCP requests by session ID within each lure. The server issues an ID on initialization and also accepts client-supplied IDs. Neither verifies a visitor's identity.

### Analytics

Open **Analytics** to compare requests and successful interactions over a UTC range. Select a chart interval with the pointer or arrow keys. Shift extends the selection, Enter opens Events and Escape clears it. CSV downloads contain the displayed aggregates.

- Analytics includes unrouted requests. Local tests are isolated. Requests linked to experiment reviews are excluded unless you choose **Include, labelled**.
- An interaction is an answered HTTP message, a successful completion, a successful MCP tool result or an answered A2A message. Depth counts interactions in linked sessions only. IPs never join steps.
- Drop-offs open a range-specific Sessions list, including A2A contexts. A server-issued MCP ID only links requests after the client sends it back. A missing step can mean the client skipped it or it fell outside the retained range.
- The earliest retained request marks the start of coverage. AgentPot records heartbeat interruptions from this version onwards. Quiet periods before that cannot establish downtime. Older metadata-only captures may lack message or follow-up flags; only confirmed interactions count.

- Search by any four or more characters of a conversation ID, or by a full source address or its prefix. If several peers used the same ID, matching any one brings up the whole retained conversation. Use `[` and `]` to move through filtered sessions.
- Highlighted patterns in HTTP transcripts are unverified claims. Nearby requests from the same address are context only. A discovery link appears only when the client used a start URL issued by the decoy.
- Session counts and activity times reflect only retained messages. Deleting the last retained message also removes the session state. Older captures without state show as **Unknown**.

## What gets stored

By default, AgentPot writes visitor messages, selected model prompts, MCP tool arguments and synthetic replies to local SQLite. `AGENTPOT_CAPTURE` sets the initial mode. Saving **Retention → Capture** takes precedence and applies to new events without restarting. **Metadata only** keeps earlier captures unless you check **Also delete stored content now**, which removes stored content and derived mentions while retaining event metadata.

| Data                         | Handling in both capture modes                                                                                                                                                                                       |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Selected metadata            | Retains accept, language and encoding preferences, user agent, content and transport headers, cache directives, browser hints, fetch metadata and MCP protocol or session IDs. Values are limited to 256 characters. |
| Other headers                | Discards authorization, cookies, forwarding headers and custom API keys.                                                                                                                                             |
| URLs                         | Discards query strings and unrecognized paths.                                                                                                                                                                       |
| Credential-named JSON fields | Redacts values before storage.                                                                                                                                                                                       |

**Free text is never scanned for secrets or personal information.** A password pasted into a message can still end up in a content capture. Even metadata can contain sensitive visitor-supplied values. Redaction changes apply only to new captures.

## Interpret the evidence

- Local mode uses the connection address. [Compose](./deployment.md) accepts one `X-Real-IP` from the configured proxy. Neither mode stores forwarding headers or uses `X-Forwarded-For` to identify a peer. With `AGENTPOT_TRUST_CLOUDFLARE=1`, a request whose `X-Real-IP` is a Cloudflare edge is attributed to its `CF-Connecting-IP` instead. See [Behind Cloudflare](./deployment.md#3-configure-https-and-sign-in).
- The country next to a peer comes from a bundled offline database ([ip-location-db](https://github.com/sapics/ip-location-db) iptoasn, public domain) at capture time. Addresses never leave the host. Country is a rough network registration hint, not the visitor's location, and VPNs, proxies and cloud hosts often mask it. Private and loopback addresses have none, and earlier captures don't gain one.
- Compose limits the whole decoy to 600 requests per minute across all hosts. Requests over that limit return `429` without writing events.
- AgentPot records a request when the response finishes or the connection closes. A finished response means the operating system accepted it, not that the client received it. Parser errors that never reach the request handler don't appear in Events.
- The decoy accepts 120 requests per source per minute. It records only the first `429` rejection per source per window. Later retries and requests rejected because the source table is full do not add events.
- Body sizes measure payload bytes. A size may be missing if the body wasn't fully read or the response didn't finish. Unknown historical measurements stay null.
- MCP lures advertise tools and can also advertise an attached fictional resource. List requests for resources, resource templates and prompts return empty lists when none are available. Unsupported operations still return JSON-RPC `-32601`. Use the exact URI from `resources/list` to read an attached resource. An unknown URI returns `-32002` when the lure offers a resource.
- Events stores JSON-RPC error codes and the decoy's error messages in both capture modes. Requested tool names, resource URIs and prompt names are bounded, untrusted metadata. In content mode, rejected argument objects sent to a known tool go through the same redaction and truncation as accepted arguments.
- **Decoy activity** in a request shows artifact and resource stages, issued follow-ups, and retained linked requests. A canary can be fetched by a different peer from the issuing request, including an automated link preview. AgentPot uses the issued reference to connect the requests. Signed URL paths appear as templates in Events, and the links work only on the decoy listener.
- For MCP `tools/list` requests recorded with content capture, expand **Response body** in Events to see the JSON sent by the decoy. Older and metadata-only records can show tool names without the body.
- AgentPot marks truncation at 4,096 characters per string and 8,192 characters per serialized evidence record. New captures identify the visitor field and distinguish stored bytes, bytes dropped from long strings and bytes cut from the serialized JSON.

## Export captures

JSON and JSONL downloads cover the whole filtered result, not just the first 50 requests. Include raw events to download captured content, including truncation markers. You can also download individual sessions. Treat exports as sensitive.

Downloads exclude new arrivals. Rows deleted while a download streams may be missing. Each console process allows two active downloads. If both slots are busy, retry after five seconds.

## Retention and deletion

The defaults are **7 days, 10,000 events and 512 MiB of stored evidence**. Change them in **Retention**. Cleanup runs at startup, on the UTC hour, on every insert and when you save limits. AgentPot removes the oldest events until all limits are met. Review and export the affected events before saving a lower limit.

Each request and interaction counts separately. An HTTP turn needs two rows. If you previously set a limit of one event, raise it to allow follow-ups. Other traffic can still evict an active conversation at low limits.

The byte limit counts UTF-8 evidence after redaction and truncation, plus stored request metadata even in metadata-only mode. On upgrade, existing metadata counts at the next cleanup. The cap excludes SQLite overhead, indexes, experiment reports and logs.

### Delete captures

1. Open **Retention → Delete now**. Choose all events or events before a date (midnight UTC).
2. Check the preview. Deletion affects every account and can remove [linked experiments](./evaluation.md#compare-results).
3. Confirm the deletion. To delete everything, type `delete everything` exactly. If the event set changes, review the updated count and confirm again. Capture continues after deletion.

Retention shows 30 days of purge history, the database size and its write-ahead log size. Deleting rows may leave the SQLite file the same size. SQLite secure deletion overwrites deleted content in database pages, but older copies may remain in the write-ahead log, filesystem snapshots, backups and exports.

When the log exceeds twice the database size, **Checkpoint and compact** runs a checkpoint and `VACUUM`. The decoy continues answering and holds up to 1,000 new events in memory until compaction finishes. It reports any events dropped beyond that bound. Saving limits never compacts the database.
