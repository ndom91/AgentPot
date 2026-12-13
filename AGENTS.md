# AgentPot

AgentPot is an early-stage defensive deception project for studying AI agents and
probes against AI services. It currently has local HTTP agent, OpenAI-compatible,
and MCP decoys; do not describe planned functionality as implemented.

## Development

- Use Node.js 26 and pnpm 12.
- Run `pnpm dev` for the development server.
- Verify changes with `pnpm check`, `pnpm typecheck`, `pnpm test`, and `pnpm build`
  as appropriate.
- Use Biome for formatting and linting. Follow the existing TypeScript and React
  conventions.
- Load required page data in TanStack Router loaders using the same query options
  as the page. Use route `pendingComponent`s; `src/router.tsx` sets a 500 ms
  delay and a 250 ms minimum display time. Reserve `useDelayed` for local panels.
- Keep current content, labels and links together during filter changes with
  `keepPreviousData` or deferred search state for suspense queries. Show initial
  errors immediately and keep usable data visible on background refresh errors.
- Keep related SQLite reads in a synchronous `readTransaction`. Finish the read
  before streaming or awaiting anything. Select whole requests by ID before
  grouping so time filters never split input and transport records.
- TanStack Start generates `src/routeTree.gen.ts`; do not edit it by hand.
- `pnpm build` creates `dist/`; `pnpm start` runs the built server.

## Security principles

- Treat all visitor traffic, reported identities, prompts, tool arguments and
  captured content as untrusted. Self-reported information is not verified fact.
- Do not execute visitor-supplied commands, fetch visitor-supplied URLs, expose real
  credentials, or connect decoys to real production systems.
- Keep decoys isolated from administrative interfaces and
  sensitive data. Do not assume the current scaffold is hardened for exposure.
- Discard query strings and all HTTP headers except the bounded metadata
  allowlist in decoy.mjs. Never capture authorization, cookies, forwarding
  headers or arbitrary custom headers. Redact credential-named JSON fields
  before persistence. Free text is intentionally not scanned and may contain
  secrets. Treat captured content as sensitive and dangerous to render.
- Work only against systems and agents the operator owns or is authorized to test.

## Project notes

`notes/` is gitignored and may contain local planning material. Do not make
committed documentation or code depend on those files being present.
