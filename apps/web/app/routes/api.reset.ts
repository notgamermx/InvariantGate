import type { ActionFunctionArgs } from "react-router";
import { getD1Store } from "~/lib/d1-store.server";

export async function action({ context }: ActionFunctionArgs) {
  const store = await getD1Store(context.cloudflare.env.DB);
  await store.clearAll();
  return Response.json({
    ok: true,
    snapshot: await store.getSnapshot(),
    evaluations: [],
  });
}
