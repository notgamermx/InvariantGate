import path from "node:path";
import type { ActionFunctionArgs } from "react-router";
import {
  loadReviewerConfig,
  saveReviewerConfig,
  type ReviewerConfig,
} from "@invariantgate/core";
import { getStore } from "~/lib/store.server";

function getRepoRoot(): string {
  // apps/web -> repo root is ../..
  return path.resolve(process.cwd(), "../..");
}

export async function loader() {
  const { config, sourcePath } = loadReviewerConfig(getRepoRoot());
  const store = getStore();
  return Response.json({
    config,
    sourcePath: sourcePath ?? null,
    invariants: store.getInvariants(),
  });
}

export async function action({ request }: ActionFunctionArgs) {
  try {
    const body = (await request.json()) as {
      type:
        | "save_reviewer_config"
        | "toggle_invariant"
        | "add_invariant";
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

    const store = getStore();
    const repoRoot = getRepoRoot();

    if (body.type === "save_reviewer_config" && body.config) {
      const savedPath = saveReviewerConfig(repoRoot, body.config);
      return Response.json({
        ok: true,
        savedPath,
        config: body.config,
        snapshot: store.getSnapshot(),
      });
    }

    if (body.type === "toggle_invariant" && body.code) {
      const current = store.getInvariants().find((r) => r.code === body.code);
      if (!current) {
        return Response.json({ error: `Invariant ${body.code} not found` }, { status: 404 });
      }
      store.upsertInvariant({ ...current, active: Boolean(body.active) });
      return Response.json({ ok: true, snapshot: store.getSnapshot() });
    }

    if (body.type === "add_invariant" && body.invariant) {
      const inv = body.invariant;
      const now = new Date().toISOString();
      store.upsertInvariant({
        id: `inv-custom-${inv.code.toLowerCase().replace(/[^a-z0-9]/g, "-")}`,
        code: inv.code.trim().toUpperCase(),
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

      // Also sync into .reviewer.yml system_invariants so AI reviewer enforces it too
      const { config } = loadReviewerConfig(repoRoot);
      const exists = config.systemInvariants.some((s) => s.id === inv.code.trim().toUpperCase());
      if (!exists) {
        config.systemInvariants.push({
          id: inv.code.trim().toUpperCase(),
          severity: inv.severity,
          rule: `${inv.name.trim()}: ${inv.description.trim()}`,
        });
        saveReviewerConfig(repoRoot, config);
      }

      return Response.json({
        ok: true,
        config,
        snapshot: store.getSnapshot(),
      });
    }

    return Response.json({ error: "Unsupported action type" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update rules";
    return Response.json({ error: message }, { status: 500 });
  }
}
