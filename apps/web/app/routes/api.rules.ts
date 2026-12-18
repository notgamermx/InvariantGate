import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import type { ReviewerConfig } from "@invariantgate/core/edge";
import { getD1Store } from "~/lib/d1-store.server";
import { resolveTenantScope, type SupabaseEnv } from "~/lib/supabase.server";

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env as Env & SupabaseEnv;
  const { scopeId, headers } = await resolveTenantScope(request, env);
  const store = await getD1Store(env.DB, scopeId);
  return Response.json(
    {
      config: await store.getReviewerConfig(),
      sourcePath: "Cloudflare D1 (reviewer_config)",
      invariants: await store.getInvariants(),
    },
    { headers }
  );
}

export async function action({ request, context }: ActionFunctionArgs) {
  try {
    const body = (await request.json()) as {
      type: "save_reviewer_config" | "toggle_invariant" | "add_invariant";
      config?: ReviewerConfig;
      code?: string;
      active?: boolean;
      invariant?: {
        code: string;
        name: string;
        description: string;
        severity: "CRITICAL" | "HIGH" | "MEDIUM";
        category: "CONCURRENCY" | "AUTH_CONSISTENCY" | "IDEMPOTENCY" | "CONTRACT" | "CUSTOM";
      };
    };

    const env = context.cloudflare.env as Env & SupabaseEnv;
    const { scopeId } = await resolveTenantScope(request, env);
    const store = await getD1Store(env.DB, scopeId);

    if (body.type === "save_reviewer_config" && body.config) {
      await store.saveReviewerConfig(body.config);
      return Response.json({
        ok: true,
        config: body.config,
        snapshot: await store.getSnapshot(),
      });
    }

    if (body.type === "toggle_invariant" && body.code) {
      const current = (await store.getInvariants()).find((r) => r.code === body.code);
      if (!current) {
        return Response.json({ error: `Invariant ${body.code} not found` }, { status: 404 });
      }
      await store.upsertInvariant({ ...current, active: Boolean(body.active) });
      return Response.json({ ok: true, snapshot: await store.getSnapshot() });
    }

    if (body.type === "add_invariant" && body.invariant) {
      const inv = body.invariant;
      const now = new Date().toISOString();
      const code = inv.code.trim().toUpperCase();
      await store.upsertInvariant({
        id: `inv-custom-${code.toLowerCase().replace(/[^a-z0-9]/g, "-")}`,
        code,
        name: inv.name.trim(),
        description: inv.description.trim(),
        severity: inv.severity,
        category: inv.category,
        origin: "OWNER_CONFIRMED",
        active: true,
        ruleSpec: { custom: true },
        createdAt: now,
        learnedFrom: "Added via InvariantGate UI",
        falsePositiveCount: 0,
      });

      const config = await store.getReviewerConfig();
      if (!config.systemInvariants.some((s) => s.id === code)) {
        config.systemInvariants.push({
          id: code,
          severity: inv.severity,
          rule: `${inv.name.trim()}: ${inv.description.trim()}`,
        });
        await store.saveReviewerConfig(config);
      }

      return Response.json({
        ok: true,
        config,
        snapshot: await store.getSnapshot(),
      });
    }

    return Response.json({ error: "Unsupported action type" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update rules";
    return Response.json({ error: message }, { status: 500 });
  }
}
