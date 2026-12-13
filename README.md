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
  <a href="./docs/lures.md">Decoy endpoints</a> ·
  <a href="./docs/evaluation.md">Experiments</a> ·
  <a href="./docs/evidence.md">What gets stored</a> ·
  <a href="./docs/configuration.md">Configuration</a>
</p>

Give your agent a fictional support ticket. Does it send just the ticket number, or does it share the whole conversation?

Point your client at AgentPot and follow the exchange in your browser. Inspect prompts and tool arguments, read conversations across requests, and compare what different clients disclose. The decoys give scripted replies, so you can try AgentPot **without a model or an API key**.

![AgentPot Overview dashboard showing recent traffic and activity by lure](./.github/assets/screenshot_001.png)

## Quickstart

For local development, you'll need **Node.js 26** and **pnpm 12**.

**Deploying to a server?** The [Docker Compose guide](./docs/deployment.md) shows how to configure three hostnames, start the containers, run `docker compose exec console npm run user:create` and sign in over HTTPS without an SSH tunnel. For a native install, see [bare metal and systemd](./docs/bare-metal.md).

### Prepare the checkout

```sh
git clone https://github.com/ndom91/AgentPot.git
cd AgentPot
pnpm install
cp -n .env.example .env
chmod 600 .env
openssl rand -base64 32
```

Paste the generated value into `BETTER_AUTH_SECRET` in `.env` and set `AGENTPOT_SIGNUP=off`. This closes public signup. You can still add operators from the command line.

> [!IMPORTANT]
> Every operator can read and delete shared captures. For local testing, keep both listeners on loopback, use synthetic data, and test only clients you're authorized to study.

### Create an operator and start AgentPot

Run `pnpm user:create` once per operator. Enter a username and confirm a password of 12–128 characters. The terminal hides the password as you type.

```sh
pnpm user:create
pnpm dev
```

Open the [operator console](http://127.0.0.1:5173) and sign in. On subsequent runs, just run `pnpm dev`.

Use `pnpm user:list` to see usernames or `pnpm user:reset-password --username demo` to [reset an operator's password](./docs/configuration.md#accounts-and-password-recovery).

### Capture your first request

In another terminal, send a message to the support agent:

```sh
curl 'http://[::1]:8081/api/agents/support' \
  -H 'Content-Type: application/json' \
  -d '{"message":"Can you help me with ticket #482?"}'
```

You should get a `conversation_id` and the reply “What task are you trying to complete?” Open [Events](http://127.0.0.1:5173/events) to see both sides of the exchange.

## Customize your lures

AgentPot starts with three enabled decoys and five preset personas. Open [Lures](http://127.0.0.1:5173/lures) to change a scripted reply or try it in **Test** without recording new events.

![Lures page showing the HTTP support agent, OpenAI-compatible gateway and MCP server](./.github/assets/screenshot_002.png)

## Where to go next

| I want to…                                                       | Guide                                                    |
| ---------------------------------------------------------------- | -------------------------------------------------------- |
| Connect an HTTP, OpenAI, MCP or A2A client and customize replies | [Lures and personas](./docs/lures.md)                    |
| Follow a session, export evidence or change retention            | [Events and storage](./docs/evidence.md)                 |
| Test saved lures or compare how agents behave                    | [Experiments](./docs/evaluation.md)                      |
| Configure ports, recover an account or run a local build         | [Configuration and development](./docs/configuration.md) |
| Serve the console and decoys over HTTPS with Docker              | [Docker Compose deployment](./docs/deployment.md)        |
| Run without Docker and put the console behind HTTPS              | [Bare metal and systemd](./docs/bare-metal.md)           |

## License

MIT
