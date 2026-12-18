import { getStore } from "~/lib/store.server";

export async function loader() {
  const store = getStore();
  return Response.json({
    snapshot: store.getSnapshot(),
    evaluations: store.getRecentEvaluations(50),
    dbPath: store.dbPath,
  });
}
