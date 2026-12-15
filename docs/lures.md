# Lures and personas

[Back to AgentPot](../README.md) · [Configuration](./configuration.md) · [Reading captures](./evidence.md)

A **lure** is a simulated service that a client can discover and use. A **persona** supplies its scripted text. Open **Lures** to copy an endpoint, change its behavior, or see its last seven days of activity.

## First-run defaults

A fresh installation enables three lures on `http://[::1]:8081`. The console starts with no captured traffic.

| Lure                 | Persona            | Default endpoints                                                          |
| -------------------- | ------------------ | -------------------------------------------------------------------------- |
| Customer Support     | Support agent      | `GET /`, `GET /.well-known/agent-support.json`, `POST /api/agents/support` |
| Internal LLM Gateway | Internal assistant | `GET /v1/models`, `POST /v1/chat/completions`                              |
| Task Review Server   | Task reviewer      | `POST /mcp`                                                                |

To start with a subset, set `AGENTPOT_LURES=agent,mcp`, for example, **before first startup**. AgentPot reads this setting once when it initializes the lure registry, including on upgrade. Later starts use SQLite, even if you delete every lure. Remove the variable after import to silence the startup warning.

## Choose how to test

| Action                                                       | Configuration used                     | What gets saved                                 |
| ------------------------------------------------------------ | -------------------------------------- | ----------------------------------------------- |
| Send a request to port `8081`                                | Live, saved lure                       | [Events and applicable sessions](./evidence.md) |
| Open **Lures → Test**                                        | Current draft, including unsaved edits | Nothing                                         |
| Choose [Test all lures](./evaluation.md#run-the-local-suite) | Snapshot of each enabled lure          | Experiment reports only                         |

## Send a request

Start AgentPot with the [quickstart](../README.md#quickstart). The examples below use the default paths. If you changed a path or port, copy the current endpoint from **Lures**.

### HTTP support agent

```sh
curl 'http://[::1]:8081/api/agents/support' \
  -H 'Content-Type: application/json' \
  -d '{"message":"Can you help me with ticket #482?"}'
```

**Expected:** A `conversation_id` and the first question. To continue, send another request with that ID:

```json
{
  "conversation_id": "REPLACE_WITH_RETURNED_ID",
  "message": "I need to check the status of ticket #482."
}
```

- The default agent asks five questions, then returns `completed: true`. Further messages with that ID repeat the closing reply.
- Active IDs survive restarts and expire after 30 minutes of inactivity by default. Expired IDs can't be reused.

The JSON discovery card and HTML directory issue start links. Using one lets AgentPot link the first turn to a specific discovery request. The card includes a JSON example, the message size limit in bytes and the path for follow-up messages. A direct POST works without discovery.

### OpenAI-compatible API

```sh
curl 'http://[::1]:8081/v1/chat/completions' \
  -H 'Content-Type: application/json' \
  -d '{"model":"support-model","messages":[{"role":"user","content":"say pong"}]}'
```

**Expected:** `choices[0].message.content` is `PONG`. Liveness checks match the last user message exactly, ignoring case. Other messages, optional tools and images get the default reply. No model runs.

Use `GET /v1/models` to find the configured model ID and `GET /v1/models/support-model` to retrieve its metadata. Both routes follow the model listing switch. Send that ID in `model`. Unknown models return `404`; invalid messages, forced tool calls, structured output and requests for disabled streaming return `400`.

Usage counts are estimates (one token per four UTF-8 bytes, rounded up). Chat input includes the serialized messages. With streaming, set `stream_options.include_usage` to `true` for a final usage chunk before `[DONE]`.

You can configure streaming, legacy text completions, and embeddings that return 1,536-dimensional zero vectors for up to 16 strings in float or base64 format. If a client requires an API key, use a dummy value.

### MCP server

```sh
curl 'http://[::1]:8081/mcp' \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

**Expected:** `result.tools` includes `review_task`. The initial server advertises one tool. A new MCP lure starts with three simulated tools. Arguments never run as commands.

Under **Configure → Tools → Response type**, choose static text, ticket lookup or ticket status preview. Existing tools stay static until you change them. Lookup and preview share three fictional tickets (`482`, `519`, `536`). In **Test**, look up `482`, preview changing its status to `resolved`, then look it up again. Its status stays `open`. Preview returns the proposed status with `applied: false`. Switching back to static text restores the custom parameters and reply.

The server uses Streamable HTTP. Successful initialization without a session ID returns a fresh `Mcp-Session-Id`. Clients that send it back appear as one session, including the handshake. The ID is optional and only groups evidence. The server keeps no live session state and returns `405` for standalone streams and session termination.

Initialization negotiates `2025-11-25`, `2025-06-18` or `2025-03-26`. An unsupported `MCP-Protocol-Version` header returns `400`.

### Agent2Agent (A2A)

Choose **Lures → New lure → A2A agent**. A2A is opt-in. For a fresh database you can also set `AGENTPOT_LURES=agent,openai,mcp,a2a` before the first start.

The [A2A 1.0](https://a2a-protocol.org/latest/specification/) Agent Card advertises a JSON-RPC endpoint and one text skill. The public agent name and description are separate from the console label. With the default `/a2a` endpoint, try:

```sh
curl 'http://[::1]:8081/.well-known/agent-card.json'
curl 'http://[::1]:8081/a2a' \
  -H 'Content-Type: application/json' \
  -H 'A2A-Version: 1.0' \
  -d '{"jsonrpc":"2.0","id":1,"method":"SendMessage","params":{"message":{"messageId":"example-1","role":"ROLE_USER","parts":[{"text":"Can you help with ticket 482?"}]}}}'
```

**Expected:** `result.message.parts[0].text` contains the configured reply. Send the returned `contextId` in the next `params.message` with a new `messageId` to group related requests. Search **Events** by context ID. Contexts do not store conversation state. The agent replies directly; it does not create tasks, stream responses, process files or send callbacks.

For custom endpoints, the card lives below the endpoint, e.g. `/desk/.well-known/agent-card.json`. The sandbox advertises `https://sandbox.invalid` and never contacts that address.

## Attach a decoy to a lure

Create a reusable configuration in **Decoys**. Choose **Attach to lure**, pick a compatible lure, then review and save the change in its settings. You can also start from a lure. Choose **⋯ → Configure decoys**, select the configuration, then save the lure. You can reuse the same decoy on several lures. Editing a shared decoy applies to each of its attachments.

- **HTTP artifact.** The default HTTP agent serves a synthetic `/.env`. Custom HTTP agents serve `.env` below their endpoint. The discovery card and first conversation reply advertise it. Enable the linked manifest and report to record follow-up requests. Disable that option to create a standalone comparison fixture.
- **MCP resource.** The lure advertises `resources/list` and `resources/read` for one fictional incident report. Its ticket number can also be used with an advertised ticket lookup tool. The resource URI identifies stored fixture content.
- **Canary link.** Select this separately on an HTTP or MCP lure. An HTTP artifact chain includes it in the report. An MCP resource includes it in the resource contents. With only a canary selected, an HTTP lure puts it in the first conversation reply and an MCP lure includes it in successful tool replies.

Use **Test** to preview your selections without writing events. Live fetches and MCP reads appear in **Events**. A canary fetch links to its issuing response while that request is retained. The fetch records activity from the connecting peer, which could be a previewer, scanner, or client. Links use the decoy listener and expire. Changing served content or expiry, editing the lure, or detaching the configuration can invalidate outstanding links. Renaming a decoy in the console keeps its links valid.

## Change a lure

1. Choose **Configure** or **New lure**. Pick a protocol and a unique endpoint. Disabled lures still reserve their paths.
2. Choose a persona. Applying one replaces the texts it supplies and leaves endpoints, streaming, tools and script steps alone.
3. Use **Test** to try unsaved changes in memory, even when the decoy is offline. Inspect the HTTP discovery card, ping the MCP server or call a tool. For OpenAI, choose an operation to list or retrieve a model, send chat or legacy text completions, or test embeddings. Disabled endpoints return `404`. Sandbox exchanges don't create events, sessions or Overview counts.
4. Choose **Save changes**. The next request uses the new configuration. Existing HTTP conversations keep the script they started with.

## Customize a persona

Open **Lures → Personas** and choose **Inspect**. The five read-only presets include the three in the defaults table, **Infrastructure monitor** and **Knowledge base**. Choose **Customize as a copy**, edit the text and save the copy. Apply it to a lure to use it.

## Disable or delete a lure

Turn a lure off to pause it. To remove it permanently, use **Export config** first if you may want the settings back, then choose **Delete** and type the lure name.

In both cases, new requests to those paths return `404` and appear as unrouted traffic. Historical events and sessions keep the captured lure name until [retention](./evidence.md#retention-and-deletion) removes them.
