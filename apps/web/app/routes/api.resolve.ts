import type { ActionFunctionArgs } from "react-router";
import { getD1Store, resolveEpistemicQuestionD1 } from "~/lib/d1-store.server";
import { resolveTenantScope, type SupabaseEnv } from "~/lib/supabase.server";

export async function action({ request, context }: ActionFunctionArgs) {
  try {
    const body = (await request.json()) as {
      questionId?: string;
      optionId?: string;
      actor?: string;
    };
    if (!body.questionId || !body.optionId) {
      return Response.json({ error: "questionId and optionId are required" }, { status: 400 });
    }
    const env = context.cloudflare.env as Env & SupabaseEnv;
    const { scopeId } = await resolveTenantScope(request, env);
    const store = await getD1Store(env.DB, scopeId);
    const resolution = await resolveEpistemicQuestionD1(
      store,
      body.questionId,
      body.optionId,
      body.actor
    );
    return Response.json({
      resolution,
      snapshot: await store.getSnapshot(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to resolve epistemic question";
    return Response.json({ error: message }, { status: 500 });
  }
}
