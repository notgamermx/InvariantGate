import type { ActionFunctionArgs } from "react-router";
import { getD1Store } from "~/lib/d1-store.server";
import { resolveTenantScope, type SupabaseEnv } from "~/lib/supabase.server";

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env as Env & SupabaseEnv;
  const { scopeId, headers } = await resolveTenantScope(request, env);
  const store = await getD1Store(env.DB, scopeId);
  await store.clearAll();
  return Response.json(
    {
      ok: true,
      snapshot: await store.getSnapshot(),
      evaluations: [],
    },
    { headers }
  );
}
