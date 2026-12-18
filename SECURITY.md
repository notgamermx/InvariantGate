# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.1.x` | Yes |

## Security Architecture

- **Secrets Management**: API keys (`AI_API_KEY`, `SUPABASE_ANON_KEY`, `TURNSTILE_SECRET`) are never committed to source control and must be provided via Cloudflare Workers secrets (`wrangler secret put`), GitHub Actions secrets, or gitignored `.dev.vars`.
- **Bot Verification**: Cloudflare Turnstile tokens are validated server-side against `https://challenges.cloudflare.com/turnstile/v0/siteverify` with strict `action` and `hostname` checks (fail-closed).
- **OAuth Tokens**: GitHub OAuth `provider_token` values are stored exclusively in `HttpOnly`, `SameSite=Lax`, `Secure` cookies and never exposed to client-side JavaScript.

## Reporting a Vulnerability

If you discover a security vulnerability in InvariantGate, please do **not** open a public issue. Instead, report it privately via GitHub Security Advisories (`Security → Advisories → Report a vulnerability`) in this repository. We will acknowledge your report within 48 hours and work with you on a coordinated fix.
