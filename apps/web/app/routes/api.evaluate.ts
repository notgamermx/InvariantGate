import type { ActionFunctionArgs } from "react-router";
import type { PullRequestInput } from "@invariantgate/core/edge";
import { evaluatePullRequestD1, getD1Store } from "~/lib/d1-store.server";
import { resolveTenantScope, type SupabaseEnv } from "~/lib/supabase.server";

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env as Env & SupabaseEnv;
  const { scopeId, headers } = await resolveTenantScope(request, env);

  try {
    const body = (await request.json()) as { pr: PullRequestInput };
    if (
      !body.pr ||
      !body.pr.filePath ||
      typeof body.pr.diffCode !== "string" ||
      body.pr.diffCode.length > 200_000
    ) {
      return Response.json(
        { error: "Request body must include `pr` with `filePath` and `diffCode` (<= 200KB)." },
        { status: 400, headers }
      );
    }
    const store = await getD1Store(env.DB, scopeId);
    const evaluation = await evaluatePullRequestD1(store, body.pr);
    return Response.json(
      {
        evaluation,
        allEvaluations: await store.getRecentEvaluations(50),
        snapshot: await store.getSnapshot(),
      },
      { headers }
    );
  } catch {
    return Response.json({ error: "Evaluation failed." }, { status: 500, headers });
  }
}
