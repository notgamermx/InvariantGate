import type { ActionFunctionArgs } from "react-router";

export async function action({ request }: ActionFunctionArgs) {
  try {
    const body = (await request.json()) as {
      baseUrl?: string;
      apiKey?: string;
      model?: string;
    };
    const baseUrl = body.baseUrl?.trim();
    const model = body.model?.trim();
    const apiKey = body.apiKey?.trim() ?? "";

    if (!baseUrl || !model) {
      return Response.json({ error: "BASE_URL and MODEL are required." }, { status: 400 });
    }

    const start = Date.now();
    const endpoint = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        max_tokens: 12,
        messages: [{ role: "user", content: "Reply with OK" }],
      }),
    });

    const latencyMs = Date.now() - start;
    if (!res.ok) {
      const errText = await res.text();
      return Response.json(
        { ok: false, latencyMs, error: `HTTP ${res.status}: ${errText.slice(0, 220)}` },
        { status: 400 }
      );
    }

    return Response.json({ ok: true, latencyMs, model, endpoint });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Connection test failed";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
