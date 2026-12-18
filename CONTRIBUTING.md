# Contributing to InvariantGate

Thank you for your interest in contributing to **InvariantGate**!

## Development Setup

1. Fork and clone the repository:
   ```bash
   git clone https://github.com/notgamermx/InvariantGate.git
   cd InvariantGate
   npm install
   ```
2. Build all workspaces and run tests:
   ```bash
   npm run build
   npm test
   ```
3. Run the web app locally:
   ```bash
   npm run dev
   ```

## Pull Request Guidelines

- Keep PRs focused on a single feature, bug fix, or invariant rule.
- Add or update unit tests in `packages/core/src/test/` when changing the parser, invariant engine, or `.reviewer.yml` logic.
- Never commit API keys, `.dev.vars`, `.env*`, or local `.db` files.
- Ensure `npm run build` and `npm test` pass before opening a PR.

## Reporting Issues

Open a GitHub Issue with reproduction steps, expected vs. actual behavior, and relevant logs or diff snippets.
