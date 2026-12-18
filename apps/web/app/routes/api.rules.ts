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
  const env = context.cloudflare.env as Env & SupabaseEnv;
  const { scopeId, headers } = await resolveTenantScope(request, env);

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

    const store = await getD1Store(env.DB, scopeId);

    if (body.type === "save_reviewer_config" && body.config) {
      const serialized = JSON.stringify(body.config);
      if (serialized.length > 50_000 || (body.config.ignore?.length ?? 0) > 100) {
        return Response.json(
          { error: "Reviewer config exceeds maximum allowed size (50KB / 100 ignore patterns)." },
          { status: 400, headers }
        );
      }
      await store.saveReviewerConfig(body.config);
      return Response.json(
        {
          ok: true,
          config: body.config,
          snapshot: await store.getSnapshot(),
        },
        { headers }
      );
    }

    if (body.type === "toggle_invariant" && body.code) {
      const current = (await store.getInvariants()).find((r) => r.code === body.code);
      if (!current) {
        return Response.json(
          { error: `Invariant ${body.code} not found` },
          { status: 404, headers }
        );
      }
      await store.upsertInvariant({ ...current, active: Boolean(body.active) });
      return Response.json({ ok: true, snapshot: await store.getSnapshot() }, { headers });
    }

    if (body.type === "add_invariant" && body.invariant) {
      const inv = body.invariant;
      const now = new Date().toISOString();
      const code = inv.code.trim().toUpperCase().slice(0, 64);
      const name = inv.name.trim().slice(0, 200);
      const description = inv.description.trim().slice(0, 2000);
      if (!code || !name || !description) {
        return Response.json(
          { error: "Invariant code, name, and description are required." },
          { status: 400, headers }
        );
      }
      await store.upsertInvariant({
        id: `inv-custom-${code.toLowerCase().replace(/[^a-z0-9]/g, "-")}`,
        code,
        name,
        description,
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
          rule: `${name}: ${description}`,
        });
        await store.saveReviewerConfig(config);
      }

      return Response.json(
        {
          ok: true,
          config,
          snapshot: await store.getSnapshot(),
        },
        { headers }
      );
    }

    return Response.json({ error: "Unsupported action type" }, { status: 400, headers });
  } catch {
    return Response.json({ error: "Failed to update rules." }, { status: 500, headers });
  }
}
