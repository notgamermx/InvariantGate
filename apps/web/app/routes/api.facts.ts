import type { ActionFunctionArgs } from "react-router";
import type { EntityType, FactStatus } from "@invariantgate/core/edge";
import { getD1Store } from "~/lib/d1-store.server";
import { resolveTenantScope, type SupabaseEnv } from "~/lib/supabase.server";

export async function action({ request, context }: ActionFunctionArgs) {
  try {
    const body = (await request.json()) as {
      entityName?: string;
      entityType?: EntityType;
      ownerHandle?: string;
      predicate?: string;
      value?: string;
      status?: FactStatus;
      sourceRef?: string;
      notes?: string;
    };

    const name = body.entityName?.trim();
    const predicate = body.predicate?.trim();
    const value = body.value?.trim();

    if (!name || !predicate || !value) {
      return Response.json(
        { error: "Entity name, predicate, and value are required." },
        { status: 400 }
      );
    }

    const env = context.cloudflare.env as Env & SupabaseEnv;
    const { scopeId } = await resolveTenantScope(request, env);
    const store = await getD1Store(env.DB, scopeId);
    const now = new Date().toISOString();
    const type: EntityType = body.entityType ?? "service";
    const prefix = type === "endpoint" ? "ep:" : type === "cache" ? "cache:" : "svc:";
    const entityId = name.startsWith(prefix) ? name : `${prefix}${name}`;

    await store.upsertEntity({
      id: entityId,
      name,
      type,
      description: body.notes?.trim() || "Recorded via System Truth Graph UI",
      ownerHandle: body.ownerHandle?.trim() || "@codeowners",
      createdAt: now,
    });

    const existing = await store.resolveTruth(entityId, predicate);
    const newFact = {
      id: `fact-ui-${Date.now()}`,
      entityId,
      predicate,
      value,
      status: body.status ?? ("ACTIVE" as const),
      confidence: body.status === "UNKNOWN" ? 0 : 1.0,
      sourceType: "OWNER_DECISION" as const,
      sourceRef: body.sourceRef?.trim() || "ui://truth-graph",
      sourceLabel: body.sourceRef?.trim() || "Recorded in Truth Graph",
      timestamp: now,
      notes: body.notes?.trim() || undefined,
    };

    if (existing.active && newFact.status === "ACTIVE") {
      await store.supersedeFact(existing.active.id, newFact);
    } else {
      await store.upsertFact(newFact);
    }

    return Response.json({
      ok: true,
      entityId,
      snapshot: await store.getSnapshot(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to save fact";
    return Response.json({ error: message }, { status: 500 });
  }
}
