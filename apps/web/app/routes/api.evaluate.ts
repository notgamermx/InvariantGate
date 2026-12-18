import type { ActionFunctionArgs } from "react-router";
import type { PullRequestInput } from "@invariantgate/core/edge";
import { evaluatePullRequestD1, getD1Store } from "~/lib/d1-store.server";

export async function action({ request, context }: ActionFunctionArgs) {
  try {
    const body = (await request.json()) as { pr: PullRequestInput };
    if (!body.pr || !body.pr.filePath || typeof body.pr.diffCode !== "string") {
      return Response.json(
        { error: "Request body must include `pr` with `filePath` and `diffCode`." },
        { status: 400 }
      );
    }
    const store = await getD1Store(context.cloudflare.env.DB);
    const evaluation = await evaluatePullRequestD1(store, body.pr);
    return Response.json({
      evaluation,
      allEvaluations: await store.getRecentEvaluations(50),
      snapshot: await store.getSnapshot(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Evaluation failed";
    return Response.json({ error: message }, { status: 500 });
  }
}
