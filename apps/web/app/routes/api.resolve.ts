import type { ActionFunctionArgs } from "react-router";
import { getD1Store, resolveEpistemicQuestionD1 } from "~/lib/d1-store.server";
import { resolveTenantScope, type SupabaseEnv } from "~/lib/supabase.server";

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env as Env & SupabaseEnv;
  const { scopeId, headers } = await resolveTenantScope(request, env);

  try {
    const body = (await request.json()) as {
      questionId?: string;
      optionId?: string;
      actor?: string;
    };
    if (!body.questionId || !body.optionId) {
      return Response.json(
        { error: "questionId and optionId are required" },
        { status: 400, headers }
      );
    }
    const store = await getD1Store(env.DB, scopeId);
    const resolution = await resolveEpistemicQuestionD1(
      store,
      body.questionId,
      body.optionId,
      body.actor?.slice(0, 120)
    );
    return Response.json(
      {
        resolution,
        snapshot: await store.getSnapshot(),
      },
      { headers }
    );
  } catch {
    return Response.json(
      { error: "Failed to resolve epistemic question." },
      { status: 500, headers }
    );
  }
}
