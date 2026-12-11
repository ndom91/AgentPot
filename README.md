# AgentPot

AgentPot is an early-stage project for exploring AI-agent and LLM-service honeypots.
This repository currently contains only the application scaffold; it does not yet
provide a honeypot or a security-hardened deployment.

## Development

Requires Node.js 26 and pnpm 12.

```sh
pnpm install
pnpm dev
```

The development server runs at http://localhost:5173.

```sh
pnpm check       # Biome lint and formatting
pnpm typecheck   # TypeScript
pnpm test        # Vitest
pnpm build       # Production build
pnpm start       # Run the production build
```
