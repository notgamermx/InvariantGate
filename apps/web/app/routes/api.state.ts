import type { LoaderFunctionArgs } from "react-router";
import { getD1Store } from "~/lib/d1-store.server";

export async function loader({ context }: LoaderFunctionArgs) {
  const store = await getD1Store(context.cloudflare.env.DB);
  return Response.json({
    snapshot: await store.getSnapshot(),
    evaluations: await store.getRecentEvaluations(50),
    dbPath: "Cloudflare D1 (invariantgate-db)",
  });
}
