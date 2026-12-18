import type { LoaderFunctionArgs } from "react-router";
import { getD1Store } from "~/lib/d1-store.server";
import { resolveTenantScope, type SupabaseEnv } from "~/lib/supabase.server";

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env as Env & SupabaseEnv;
  const { scopeId, headers } = await resolveTenantScope(request, env);
  const store = await getD1Store(env.DB, scopeId);
  return Response.json(
    {
      snapshot: await store.getSnapshot(),
      evaluations: await store.getRecentEvaluations(50),
      dbPath: "Cloudflare D1 (invariantgate-db)",
    },
    { headers }
  );
}
