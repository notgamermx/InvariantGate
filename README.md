# InvariantGate — Cognitive PR & System-Invariant Gatekeeper

InvariantGate combines a **Tree-sitter WASM deterministic invariant engine**, an **event-sourced SQLite System Truth Graph**, an **OpenAI-compatible chunked AI diff reviewer**, **`.reviewer.yml`** repo rules, and a **React Router v7** web UI + **MCP server**.

## Workspace Layout

- `packages/core` (`@invariantgate/core`):
  - Tree-sitter WASM AST extractor (`typescript`, `javascript`, `java`) + YAML/ADR/CODEOWNERS repo scanner
  - SQLite (`node:sqlite`) System Truth Graph with `SUPERSEDES` lineage
  - `.reviewer.yml` parser (`ignore`, `custom_rules`, `system_invariants`)
  - OpenAI-compatible chunked diff reviewer (`BASE_URL`, `API_KEY`, `MODEL` — works with OpenAI, OpenRouter, Groq, Together, Ollama, LM Studio)
  - GitHub REST API client for fetching PR files/diffs, posting inline PR review comments, and replying to `@invariantgate` mentions
- `packages/cli` (`@invariantgate/cli`):
  - `scan`: ingests K8s/Compose YAML, `CODEOWNERS`, and ADRs into SQLite
  - `check`: runs `.reviewer.yml` + Tree-sitter AST + OpenAI-compatible AI review and posts inline GitHub PR review comments
  - `reply`: responds to `@invariantgate` comments on PRs
- `packages/mcp-server` (`@invariantgate/mcp-server`):
  - Stdio MCP server sharing `data/invariantgate.db` (`invariantgate://truth-graph`, `invariantgate://invariants`, `scan_repository`, `check_pr_diff`, `query_system_truth`, `resolve_epistemic_question`)
- `apps/web` (`@invariantgate/web`):
  - React Router v7 (Vite + SSR) dashboard for inspecting real GitHub PR checks, the SVG System Truth Graph, enforced invariants, and CI/MCP setup.

## Quick Start

```bash
npm install
npm run build
npm test
npm run dev
```

## GitHub Action

Drop [.github/workflows/invariantgate.yml](.github/workflows/invariantgate.yml) and [.reviewer.yml](.reviewer.yml) into your repository and set `AI_API_KEY` (secret) plus optional `AI_BASE_URL` / `AI_MODEL` (repo variables).
