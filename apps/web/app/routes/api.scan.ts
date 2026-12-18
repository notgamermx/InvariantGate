import type { ActionFunctionArgs } from "react-router";
import { ingestRepository } from "@invariantgate/core";
import { getStore } from "~/lib/store.server";

export async function action({ request }: ActionFunctionArgs) {
  try {
    const body = (await request.json().catch(() => ({}))) as { repoRoot?: string };
    const targetRoot = body.repoRoot?.trim() || process.cwd();
    const store = getStore();
    const summary = await ingestRepository(store, targetRoot);
    return Response.json({
      summary,
      snapshot: store.getSnapshot(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Repository scan failed";
    return Response.json({ error: message }, { status: 500 });
  }
}
