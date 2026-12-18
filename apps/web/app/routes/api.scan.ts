import type { ActionFunctionArgs } from "react-router";
import { getD1Store } from "~/lib/d1-store.server";
import { resolveTenantScope, type SupabaseEnv } from "~/lib/supabase.server";

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env as Env & SupabaseEnv;
  const { scopeId, headers } = await resolveTenantScope(request, env);
  const store = await getD1Store(env.DB, scopeId);
  const snapshot = await store.getSnapshot();
  return Response.json(
    {
      summary: {
        repoRoot: "Cloudflare Workers Edge",
        scannedFiles: 0,
        entitiesUpserted: snapshot.entities.length,
        factsUpserted: snapshot.facts.length,
        codeownersFound: 0,
      },
      snapshot,
      note: "Local disk scanning runs via CLI (`invariantgate scan --repo .`). On Cloudflare Workers, add facts via Verify or check any GitHub PR.",
    },
    { headers }
  );
}
