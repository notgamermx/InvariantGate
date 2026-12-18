import { ensureCoreInvariants } from "@invariantgate/core";
import { getStore } from "~/lib/store.server";

export async function action() {
  const store = getStore();
  store.clearAll();
  ensureCoreInvariants(store);
  return Response.json({
    ok: true,
    snapshot: store.getSnapshot(),
    evaluations: [],
  });
}
