import type { TruthGraphStore } from "./db.js";
import {
  evaluatePullRequestWithAdapter,
  resolveEpistemicQuestionWithAdapter,
} from "./evaluator.js";
import { groundMessyNotes, parseCodeSignals } from "./parser.js";
import { ensureCoreInvariants, matchCodeowner } from "./seed.js";
import type { EpistemicQuestion, EvaluationResult, PullRequestInput } from "./types.js";

function resolveOwnerForFile(store: TruthGraphStore, filePath: string, serviceId: string): string {
  const coDoc = store.getEntity("doc:CODEOWNERS");
  const rules = (coDoc?.metadata?.rules as Array<{ pattern: string; owners: string[] }>) ?? [];
  const matched = matchCodeowner(filePath, rules);
  if (matched) return matched;
  const svc = store.getEntity(serviceId);
  if (svc?.ownerHandle) return svc.ownerHandle;
  return "@codeowners";
}

export async function evaluatePullRequest(
  store: TruthGraphStore,
  pr: PullRequestInput
): Promise<EvaluationResult> {
  ensureCoreInvariants(store);
  return evaluatePullRequestWithAdapter(store, parseCodeSignals, pr, {
    resolveOwner: (filePath, serviceId) => resolveOwnerForFile(store, filePath, serviceId),
    groundNotes: groundMessyNotes,
  });
}

export async function resolveEpistemicQuestion(
  store: TruthGraphStore,
  questionId: string,
  optionId: string,
  actor?: string
): Promise<{
  question: EpistemicQuestion;
  newFactId: string;
  compiledInvariantCode?: string;
}> {
  return resolveEpistemicQuestionWithAdapter(store, questionId, optionId, actor);
}
