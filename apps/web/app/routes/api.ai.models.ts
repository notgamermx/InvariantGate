import type { ActionFunctionArgs } from "react-router";
import { validateAiBaseUrl } from "@invariantgate/core/edge";
import { resolveTenantScope, type SupabaseEnv } from "~/lib/supabase.server";

interface RawModelEntry {
  id?: unknown;
  owned_by?: unknown;
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env as Env & SupabaseEnv;
  const { headers: tenantHeaders } = await resolveTenantScope(request, env);

  try {
    const body = (await request.json()) as {
      baseUrl?: string;
      apiKey?: string;
    };
    const rawBaseUrl = body.baseUrl?.trim() ?? "";
    const apiKey = body.apiKey?.trim() ?? "";

    const urlCheck = validateAiBaseUrl(rawBaseUrl, false);
    if (!urlCheck.ok) {
      return Response.json(
        { ok: false, error: urlCheck.error },
        { status: 400, headers: tenantHeaders }
      );
    }

    const endpoint = `${urlCheck.url}/models`;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const res = await fetch(endpoint, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      await res.text().catch(() => "");
      return Response.json(
        { ok: false, error: `HTTP ${res.status}: Could not list models from provider.` },
        { status: 400, headers: tenantHeaders }
      );
    }

    const payload = (await res.json()) as { data?: unknown } | unknown[];
    const rawList: unknown[] = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.data)
      ? payload.data
      : [];

    const byId = new Map<string, { id: string; ownedBy?: string }>();
    for (const item of rawList) {
      if (!item || typeof item !== "object") continue;
      const entry = item as RawModelEntry;
      const id = typeof entry.id === "string" ? entry.id.trim() : "";
      if (!id || id.length > 200) continue;
      const ownedBy =
        typeof entry.owned_by === "string" && entry.owned_by.trim()
          ? entry.owned_by.trim().slice(0, 80)
          : undefined;
      if (!byId.has(id)) {
        byId.set(id, { id, ownedBy });
      }
    }

    const models = Array.from(byId.values())
      .sort((a, b) => a.id.localeCompare(b.id))
      .slice(0, 500);

    return Response.json(
      { ok: true, count: models.length, models, endpoint },
      { headers: tenantHeaders }
    );
  } catch {
    return Response.json(
      { ok: false, error: "Failed to fetch models or request timed out." },
      { status: 500, headers: tenantHeaders }
    );
  }
}
