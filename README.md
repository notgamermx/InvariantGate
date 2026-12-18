<p align="center">
  <img src=".github/logo.jpg" alt="InvariantGate PR Checker" width="180" />
</p>

# InvariantGate

**Cognitive PR & System-Invariant Gatekeeper** — catches architecture-breaking pull requests that compile, pass local unit tests, and look spotless in a diff, yet violate system-wide production rules.

[![Live App](https://img.shields.io/badge/Live-Cloudflare_Workers-F97316?style=flat-square&logo=cloudflare&logoColor=white)](https://invariantgate.freefiredond.workers.dev)
[![License: MIT](https://img.shields.io/badge/License-MIT-222222?style=flat-square)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-24+-30A46C?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![React Router v7](https://img.shields.io/badge/React_Router-v7-111111?style=flat-square&logo=reactrouter&logoColor=white)](https://reactrouter.com)

---

## Why InvariantGate?

AI coding assistants and fast-moving teams now open PRs faster than humans can review them. Diff-only reviewers miss cross-service and runtime topology failures:

- Adding a JVM/process-local `synchronized` lock to a service that runs across **12 Kubernetes replicas**
- Putting a **5-minute Redis cache** on an endpoint that embeds live `role_permissions` (breaking immediate access revocation)
- Adding **automatic retries** around a non-idempotent payment charge endpoint

**InvariantGate** separates messy human context extraction from deterministic verification:

| Anchor | Capability | Implementation |
| --- | --- | --- |
| **C1: Perceive & Ground** | Parse diffs & repo configs accurately | Tree-sitter WASM (Node CLI/MCP) + Edge AST analyzer (Workers) + YAML/ADR/CODEOWNERS ingestion |
| **C2: Remember & Retrieve** | Know what is *still* true | Event-sourced **System Truth Graph** (Cloudflare D1 / SQLite / Supabase Postgres) with explicit `SUPERSEDES` edges |
| **C3: Reason & Plan** | Deterministic rule checking | Evaluates `INV-02` (Cross-Replica Atomicity), `INV-04` (Auth Consistency), `INV-07` (Retry Idempotency) + custom `.reviewer.yml` invariants |
| **C4: Decide & Act** | Gate merges in time | GitHub Action posts inline line-anchored PR review comments + fix plans and blocks unsafe merges |
| **C5: Learn & Adapt** | Improve from owner decisions | Owner answers to unknown facts compile directly into permanent enforced invariants |
| **C6: Know What You Don't Know** | Refuse to guess | Epistemic confidence gate pauses with `NEEDS_OWNER_VERIFICATION` and pings `CODEOWNERS` whenever a required system fact is `UNKNOWN` |
| **C7: Think Together** | Shared picture for humans & agents | Live React Router v7 dashboard + stdio MCP server (`invariantgate://truth-graph`) backed by the same truth graph |

---

## Live Deployment

- **Web App**: https://invariantgate.freefiredond.workers.dev
- **Auth**: GitHub OAuth via Supabase Auth (sign in to pick your public/private repositories and PRs directly—no manual PAT entry needed)
- **Bot Protection**: Cloudflare Turnstile with fail-closed server-side Siteverify (`github_login` & `check_pr`)
- **Edge Stack**: React Router v7 (SSR) + Cloudflare Workers + Cloudflare D1 + Supabase Postgres

---

## Workspace Architecture

```text
InvariantGate/
├── apps/web/                 # React Router v7 SSR app on Cloudflare Workers + D1 + Supabase + Turnstile
├── packages/core/            # Deterministic invariant engine, Tree-sitter WASM + edge parser, OpenAI-compatible AI diff reviewer, GitHub REST client
├── packages/cli/             # GitHub Action & local CLI (`scan`, `check`, `reply`)
├── packages/mcp-server/      # Stdio MCP server exposing System Truth Graph & PR checks to IDE agents
├── .reviewer.yml             # Repository ignore globs, custom rules, and system invariants
└── .github/workflows/        # Ready-to-use GitHub Action for PR reviews & `@invariantgate` replies
```

---

## Quick Start (Local Development)

```bash
npm install
npm run build
npm test
npm run dev
```

Copy `apps/web/.dev.vars.example` to `apps/web/.dev.vars` if you want to test Supabase Auth or Cloudflare Turnstile locally.

---

## GitHub Action Setup

1. Copy [.github/workflows/invariantgate.yml](.github/workflows/invariantgate.yml) and [.reviewer.yml](.reviewer.yml) into your repository.
2. Add your OpenAI-compatible provider key as a GitHub Secret (`AI_API_KEY`) and optionally set `AI_BASE_URL` / `AI_MODEL` repository variables (works with **OpenAI, OpenRouter, Groq, Together, NVIDIA NIM, Ollama, and LM Studio**).
3. Every PR automatically gets chunked diff review + deterministic invariant checks + inline line comments. Developers can reply `@invariantgate explain this` on any PR for follow-up explanations.

---

## Connect the MCP Server

```json
{
  "mcpServers": {
    "invariantgate": {
      "command": "node",
      "args": ["packages/mcp-server/dist/index.js"]
    }
  }
}
```

Exposed resources & tools: `invariantgate://truth-graph`, `invariantgate://invariants`, `scan_repository`, `query_system_truth`, `check_pr_diff`, `get_pending_questions`, and `resolve_epistemic_question`.

---

## Deploy to Cloudflare Workers

```bash
cd apps/web
npx wrangler d1 migrations apply invariantgate-db --remote
npx wrangler secret put SUPABASE_URL --name invariantgate
npx wrangler secret put SUPABASE_ANON_KEY --name invariantgate
npx wrangler secret put TURNSTILE_SITE_KEY --name invariantgate
npx wrangler secret put TURNSTILE_SECRET --name invariantgate
npm run deploy
```

---

## License

MIT — see [LICENSE](LICENSE).
