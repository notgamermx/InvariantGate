import type { ActionFunctionArgs } from "react-router";
import { evaluatePullRequest, type PullRequestInput } from "@invariantgate/core";
import { getStore } from "~/lib/store.server";

export async function action({ request }: ActionFunctionArgs) {
  try {
    const body = (await request.json()) as { pr: PullRequestInput };
    if (!body.pr || !body.pr.filePath || typeof body.pr.diffCode !== "string") {
      return Response.json(
        { error: "Request body must include `pr` with `filePath` and `diffCode`." },
        { status: 400 }
      );
    }
    const store = getStore();
    const evaluation = await evaluatePullRequest(store, body.pr);
    return Response.json({
      evaluation,
      allEvaluations: store.getRecentEvaluations(50),
      snapshot: store.getSnapshot(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Evaluation failed";
    return Response.json({ error: message }, { status: 500 });
  }
}
