import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("api/state", "routes/api.state.ts"),
  route("api/github/check", "routes/api.github.check.ts"),
  route("api/scan", "routes/api.scan.ts"),
  route("api/evaluate", "routes/api.evaluate.ts"),
  route("api/resolve", "routes/api.resolve.ts"),
  route("api/reset", "routes/api.reset.ts"),
  route("api/rules", "routes/api.rules.ts"),
  route("api/facts", "routes/api.facts.ts"),
  route("api/ai/test", "routes/api.ai.test.ts"),
] satisfies RouteConfig;
