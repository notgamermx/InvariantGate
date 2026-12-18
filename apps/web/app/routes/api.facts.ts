import type { ActionFunctionArgs } from "react-router";
import type { EntityType, FactStatus } from "@invariantgate/core/edge";
import { getD1Store } from "~/lib/d1-store.server";
import { resolveTenantScope, type SupabaseEnv } from "~/lib/supabase.server";

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env as Env & SupabaseEnv;
  const { scopeId, headers } = await resolveTenantScope(request, env);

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

    if (
      !name ||
      !predicate ||
      !value ||
      name.length > 2000 ||
      predicate.length > 2000 ||
      value.length > 2000 ||
      (body.notes?.length ?? 0) > 2000
    ) {
      return Response.json(
        { error: "Valid entity name, predicate, and value (<= 2000 chars) are required." },
        { status: 400, headers }
      );
    }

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
      ownerHandle: body.ownerHandle?.trim().slice(0, 120) || "@codeowners",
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
      sourceRef: body.sourceRef?.trim().slice(0, 500) || "ui://truth-graph",
      sourceLabel: body.sourceRef?.trim().slice(0, 500) || "Recorded in Truth Graph",
      timestamp: now,
      notes: body.notes?.trim() || undefined,
    };

    if (existing.active && newFact.status === "ACTIVE") {
      await store.supersedeFact(existing.active.id, newFact);
    } else {
      await store.upsertFact(newFact);
    }

    return Response.json(
      {
        ok: true,
        entityId,
        snapshot: await store.getSnapshot(),
      },
      { headers }
    );
  } catch {
    return Response.json({ error: "Failed to save fact." }, { status: 500, headers });
  }
}
