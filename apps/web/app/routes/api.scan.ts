import type { ActionFunctionArgs } from "react-router";
import { getD1Store } from "~/lib/d1-store.server";

export async function action({ context }: ActionFunctionArgs) {
  const store = await getD1Store(context.cloudflare.env.DB);
  const snapshot = await store.getSnapshot();
  return Response.json({
    summary: {
      repoRoot: "Cloudflare Workers Edge",
      scannedFiles: 0,
      entitiesUpserted: snapshot.entities.length,
      factsUpserted: snapshot.facts.length,
      codeownersFound: 0,
    },
    snapshot,
    note: "Local disk scanning runs via CLI (`invariantgate scan --repo .`). On Cloudflare Workers, add facts via Verify or check any GitHub PR.",
  });
}
