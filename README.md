<p align="center">
  <img src=".github/logo.jpg" alt="InvariantGate" width="140" style="border-radius: 16px;" />
</p>

# InvariantGate

**Cognitive PR & System-Invariant Gatekeeper** — catches architecture-breaking pull requests that compile, pass local unit tests, and look spotless in a diff, yet violate system-wide production rules.

[![Live App](https://img.shields.io/badge/Live_App-Open-111111?style=flat-square)](https://invariantgate.notgamermx.workers.dev)
[![License: MIT](https://img.shields.io/badge/License-MIT-222222?style=flat-square)](LICENSE)

---

## Why InvariantGate?

AI coding assistants and fast-moving teams open pull requests faster than humans can review them. Diff-only reviewers miss cross-service and runtime topology failures:

- Adding a process-local `synchronized` lock to a service that runs across **12 replicas**
- Putting a **5-minute cache** on an endpoint that embeds live `role_permissions` (breaking immediate access revocation)
- Adding **automatic retries** around a non-idempotent payment charge call

**InvariantGate** separates messy human context extraction from deterministic verification:

| Anchor | Capability | How It Works |
| --- | --- | --- |
| **C1: Perceive & Ground** | Read diffs & repo configs accurately | AST code parsing + YAML, Architecture Decision Record (ADR), and `CODEOWNERS` ingestion tied to exact file lines |
| **C2: Remember & Retrieve** | Know what is *still* true | Event-sourced **System Truth Graph** with explicit `SUPERSEDES` edges so stale docs stop misleading reviews |
| **C3: Reason & Plan** | Deterministic rule checking | Evaluates `INV-02` (Cross-Replica Atomicity), `INV-04` (Auth Consistency), `INV-07` (Retry Idempotency), plus `.reviewer.yml` invariants |
| **C4: Decide & Act** | Gate merges in time | Posts line-anchored PR review comments with proof traces and fix plans before unsafe merges |
| **C5: Learn & Adapt** | Improve from owner decisions | Owner answers to unknown facts compile directly into permanent enforced invariants |
| **C6: Know What You Don't Know** | Refuse to guess | Epistemic confidence gate pauses with `NEEDS_OWNER_VERIFICATION` and pings `CODEOWNERS` when required system context is `UNKNOWN` |
| **C7: Think Together** | Shared picture for everyone | Live architecture & invariant dashboard keeping teammates and coding tools aligned on active rules |

---

## Live App

Open **https://invariantgate.notgamermx.workers.dev** and sign in with GitHub to select your repositories and check pull requests directly.

---

## GitHub Action Setup

1. Copy [.github/workflows/invariantgate.yml](.github/workflows/invariantgate.yml) and [.reviewer.yml](.reviewer.yml) into your repository.
2. Add your OpenAI-compatible API key as a GitHub Secret (`AI_API_KEY`) and optionally set `AI_BASE_URL` / `AI_MODEL` repository variables (works with **OpenAI, OpenRouter, Groq, Together, Ollama, and LM Studio**).
3. Every PR automatically receives chunked diff reviews, deterministic invariant checks, and inline line comments. Developers can reply `@invariantgate explain this` on any PR for follow-up explanations.

---

## Local Development

```bash
npm install
npm run build
npm test
npm run dev
```

---

## License

MIT — see [LICENSE](LICENSE).
