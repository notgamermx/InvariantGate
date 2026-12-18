import type { ActionFunctionArgs } from "react-router";
import { resolveEpistemicQuestion } from "@invariantgate/core";
import { getStore } from "~/lib/store.server";

export async function action({ request }: ActionFunctionArgs) {
  try {
    const body = (await request.json()) as {
      questionId?: string;
      optionId?: string;
      actor?: string;
    };
    if (!body.questionId || !body.optionId) {
      return Response.json({ error: "questionId and optionId are required" }, { status: 400 });
    }
    const store = getStore();
    const resolution = resolveEpistemicQuestion(store, body.questionId, body.optionId, body.actor);
    return Response.json({
      resolution,
      snapshot: store.getSnapshot(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to resolve epistemic question";
    return Response.json({ error: message }, { status: 500 });
  }
}
