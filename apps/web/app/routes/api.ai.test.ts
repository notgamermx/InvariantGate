import type { ActionFunctionArgs } from "react-router";
import { validateAiBaseUrl } from "@invariantgate/core/edge";
import { resolveTenantScope, type SupabaseEnv } from "~/lib/supabase.server";

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env as Env & SupabaseEnv;
  const { headers: tenantHeaders } = await resolveTenantScope(request, env);

  try {
    const body = (await request.json()) as {
      baseUrl?: string;
      apiKey?: string;
      model?: string;
    };
    const rawBaseUrl = body.baseUrl?.trim();
    const model = body.model?.trim();
    const apiKey = body.apiKey?.trim() ?? "";

    if (!rawBaseUrl || !model || model.length > 160) {
      return Response.json(
        { error: "Valid BASE_URL and MODEL are required." },
        { status: 400, headers: tenantHeaders }
      );
    }

    const urlCheck = validateAiBaseUrl(rawBaseUrl, false);
    if (!urlCheck.ok) {
      return Response.json(
        { ok: false, error: urlCheck.error },
        { status: 400, headers: tenantHeaders }
      );
    }

    const start = Date.now();
    const endpoint = `${urlCheck.url}/chat/completions`;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        model,
        max_tokens: 12,
        messages: [{ role: "user", content: "Reply with OK" }],
      }),
    });

    const latencyMs = Date.now() - start;
    if (!res.ok) {
      await res.text().catch(() => "");
      return Response.json(
        { ok: false, latencyMs, error: `HTTP ${res.status}: Provider rejected request.` },
        { status: 400, headers: tenantHeaders }
      );
    }

    return Response.json({ ok: true, latencyMs, model, endpoint }, { headers: tenantHeaders });
  } catch {
    return Response.json(
      { ok: false, error: "Connection test failed or timed out." },
      { status: 500, headers: tenantHeaders }
    );
  }
}
