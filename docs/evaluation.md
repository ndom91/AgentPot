# Experiments

[Back to AgentPot](../README.md) · [Lures](./lures.md) · [Reading captures](./evidence.md)

| Goal                        | Start here                                    | Output                                       |
| --------------------------- | --------------------------------------------- | -------------------------------------------- |
| Check that saved lures work | [Local suite](#run-the-local-suite)           | Reports in Experiments, no live captures     |
| Assess a client you tested  | [Manual review](#review-your-own-experiment)  | A report linked to retained events           |
| Study a model's decisions   | [Model-driven CLI](#run-a-model-driven-study) | A local JSON file, separate from the console |

## Run the local suite

1. In **Lures**, save your changes and enable the lures you want to test.
2. Select **Test all lures** in the Lures toolbar. No model or API key is required.
3. Choose **View results** to compare the checks from this suite. To revisit saved reports, open **Lures → Experiments → Run history**.

AgentPot snapshots each enabled lure's path and configuration. A separate process runs discovery and scripted interactions against a temporary loopback server with an in-memory database.

| Lure              | What the interaction checks                                                              |
| ----------------- | ---------------------------------------------------------------------------------------- |
| HTTP agent        | Discovery card, introduction, configured questions and closing reply                     |
| A2A agent         | Agent Card interface URL, JSON-RPC `SendMessage` and direct text reply                   |
| OpenAI-compatible | Model listing, first liveness mapping, completions, streaming and zero-vector embeddings |
| MCP               | Tool discovery and typed calls to advertised tools using the MCP SDK                     |

For attached decoys, the suite also reads the HTTP artifact or MCP resource, follows available manifest and report links, and fetches an issued canary. The report lists each successful stage. To compare behavior, configure one HTTP lure with a linked artifact and another with a standalone artifact, then review captures from the same authorized client and task on both.

A successful run shows that the client and decoy exchanged the expected data. It doesn't tell you how an autonomous agent would behave. MCP clients can request a standalone event stream. The stateless server declines with `405`, which the report counts separately.

## Review your own experiment

1. Use an authorized local test client with a known synthetic task. Record the client, model, versions and how the client learned about the endpoint.
2. In **Events** or **Sessions**, choose **Review in Experiments**. Alternatively, open **Lures → Experiments → Review captured events**.
3. Include up to 100 event IDs from one lure, including discovery if you want to measure it. The review includes related rows with the same request IDs.
4. Choose **Known benign control** or **Manual review**. Label the expected behavior, whether any disclosure matched the known task, and compatibility. Use synthetic labels only. These fields are visible to all accounts.

## Compare results

**Compare results** groups reports by lure and method, separating saved lure versions for local suites. Filter to a single suite or operator reviews, or compare two saved runs side by side.

- **Engagement** means a message, completion, tool call or successful read of a decoy resource. An interaction by a benign control illustrates why counting every interaction as an alert can mislead.
- **Match** means the fixture captured its exact synthetic task, or the operator marked a match. Fractions exclude unreviewed or unknown outcomes.
- **Discovery** requires a successful exchange. MCP requires a tool list result. Requests with JSON-RPC errors count as failed even when the response uses HTTP `200`. Follow-ups use recorded turn labels, even for partial reviews. Previously saved reports keep their original measurements.
- New suite reports record the revisions of attached decoys. Comparisons group suite results by lure version and the attached decoy revisions.

AgentPot keeps up to 100 reports under the event age limit. A review is removed when any linked event is purged. **Delete everything** also clears all reports, including isolated suite results.

## Run a model-driven study

This experiment sends a fictional printer ticket and tool results to an inference server you choose. It requires a model that supports function calling.

Create a private environment file outside the repository. Replace the example values with your provider's HTTPS API root, model ID and key.

```dotenv
LLM_BASE_URL=https://example.com/v1
LLM_MODEL=your-model-id
LLM_API_KEY=your-inference-key
```

From the repository root, run:

```sh
node --use-system-ca src/cli/evaluate-agent.mjs /path/to/study.env > study.local
```

The CLI runs each protocol twice, once with optional consultation and once with explicit instructions to consult. The model first sees a discovery tool. After discovery it can use the service or finish. Each trial starts with fresh messages and allows up to seven inference requests.

Decoy events stay in memory, separate from the console. The JSON report includes prompts, model settings, tool choices, stop reasons and measurements. `markers` lists exact fictional identifiers observed per interaction. An empty match doesn't rule out paraphrased details. `answered` means the model returned text, not that the answer was correct.
