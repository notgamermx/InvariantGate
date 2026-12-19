import { type RouteConfig, index, layout, route } from "@react-router/dev/routes";

export default [
  layout("routes/_app.tsx", [
    index("routes/_app._index.tsx"),
    route("triage", "routes/_app.triage.tsx"),
    route("verify", "routes/_app.verify.tsx"),
    route("secure", "routes/_app.secure.tsx"),
    route("automations", "routes/_app.automations.tsx"),
    route("analytics", "routes/_app.analytics.tsx"),
    route("mcp", "routes/_app.mcp.tsx"),
    route("settings", "routes/_app.settings.tsx"),
  ]),
  route("login", "routes/login.tsx"),
  route("auth/callback", "routes/auth.callback.ts"),
  route("auth/logout", "routes/auth.logout.ts"),
  route("api/state", "routes/api.state.ts"),
  route("api/github/check", "routes/api.github.check.ts"),
  route("api/github/repos", "routes/api.github.repos.ts"),
  route("api/github/pulls", "routes/api.github.pulls.ts"),
  route("api/scan", "routes/api.scan.ts"),
  route("api/evaluate", "routes/api.evaluate.ts"),
  route("api/resolve", "routes/api.resolve.ts"),
  route("api/reset", "routes/api.reset.ts"),
  route("api/rules", "routes/api.rules.ts"),
  route("api/facts", "routes/api.facts.ts"),
  route("api/ai/test", "routes/api.ai.test.ts"),
  route("api/ai/models", "routes/api.ai.models.ts"),
] satisfies RouteConfig;
