import type { ActionFunctionArgs } from "react-router";
import {
  buildFixAllPrompt,
  combineEvaluationMarkdown,
  computePreMergeChecks,
  fetchGitHubPullRequest,
  formatInlineCommentBody,
  inferServiceIdFromPath,
  postGitHubPullRequestReview,
  runAiDiffReview,
  validateAiBaseUrl,
  type AiReviewIssue,
  type EvaluationResult,
} from "@invariantgate/core/edge";
import { evaluatePullRequestD1, getD1Store } from "~/lib/d1-store.server";
import {
  createSupabaseServerClient,
  getGitHubTokenFromCookie,
  resolveTenantScope,
  type SupabaseEnv,
} from "~/lib/supabase.server";
import { verifyTurnstileToken, type TurnstileEnv } from "~/lib/turnstile.server";

function normalizeGitHubTarget(rawRepo?: string, rawPrNumber?: number | string): {
  repo: string;
  prNumber: number;
} {
  let cleaned = (rawRepo ?? "").trim();
  let prNumber = Number(rawPrNumber);

  // Support full GitHub URLs like https://github.com/owner/repo or .../pull/123
  const prUrlMatch = cleaned.match(
    /(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s#?]+?)(?:\.git)?(?:\/pull\/(\d+))?(?:[/?#].*)?$/i
  );
  if (prUrlMatch) {
    cleaned = `${prUrlMatch[1]}/${prUrlMatch[2]}`;
    if ((!Number.isInteger(prNumber) || prNumber <= 0) && prUrlMatch[3]) {
      prNumber = Number(prUrlMatch[3]);
    }
  } else {
    cleaned = cleaned.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
  }

  return { repo: cleaned, prNumber };
}

export async function action({ request, context }: ActionFunctionArgs) {
  try {
    const body = (await request.json()) as {
      repo?: string;
      prNumber?: number;
      token?: string;
      postComment?: boolean;
      externalPrDryRun?: boolean;
      aiBaseUrl?: string;
      aiApiKey?: string;
      aiModel?: string;
      turnstileToken?: string;
    };

    const env = context.cloudflare.env as Env &
      SupabaseEnv &
      TurnstileEnv & {
        GITHUB_TOKEN?: string;
        AI_BASE_URL?: string;
        AI_API_KEY?: string;
        AI_MODEL?: string;
      };

    // Canonical Cloudflare Turnstile Siteverify (action: check_pr)
    const botCheck = await verifyTurnstileToken({
      request,
      env,
      token: body.turnstileToken,
      expectedAction: "check_pr",
    });
    if (!botCheck.ok) {
      return Response.json(
        { error: botCheck.error ?? "Cloudflare bot verification failed." },
        { status: 403 }
      );
    }

    const { repo, prNumber } = normalizeGitHubTarget(body.repo, body.prNumber);
    const oauthToken = await getGitHubTokenFromCookie(request, env);
    const token = body.token?.trim() || oauthToken;

    if (!repo || !/^[^/\s]+\/[^/\s]+$/.test(repo) || !Number.isInteger(prNumber) || prNumber <= 0) {
      return Response.json(
        { error: "Provide a valid GitHub repository (owner/repo or GitHub URL) and PR number." },
        { status: 400 }
      );
    }

    const hasCustomBaseUrl = Boolean(body.aiBaseUrl?.trim());
    const aiBaseUrl = hasCustomBaseUrl ? body.aiBaseUrl!.trim() : (env.AI_BASE_URL || "");
    const aiApiKey = hasCustomBaseUrl
      ? (body.aiApiKey?.trim() || "")
      : (body.aiApiKey?.trim() || env.AI_API_KEY || "");
    const aiModel = body.aiModel?.trim() || env.AI_MODEL || "";

    if (aiBaseUrl) {
      const urlCheck = validateAiBaseUrl(aiBaseUrl, false);
      if (!urlCheck.ok) {
        return Response.json({ error: urlCheck.error }, { status: 400 });
      }
    }

    const { scopeId, user, headers: tenantHeaders } = await resolveTenantScope(request, env);
    const store = await getD1Store(env.DB, scopeId);
    const config = await store.getReviewerConfig();
    const { pr, files, ignoredFiles } = await fetchGitHubPullRequest(
      repo,
      prNumber,
      token,
      config.ignore
    );

    if (files.length === 0) {
      return Response.json(
        {
          error: `PR #${prNumber} in ${repo} has no reviewable files after applying .reviewer.yml ignore rules.`,
        },
        { status: 400 }
      );
    }

    const results: EvaluationResult[] = [];
    const diffFilesForAi: Array<{ filename: string; patch: string; content?: string }> = [];

    for (const file of files) {
      if (file.patch) {
        diffFilesForAi.push({ filename: file.filename, patch: file.patch, content: file.content });
      }
      if (file.language && file.content) {
        const result = await evaluatePullRequestD1(store, {
          prNumber: pr.number,
          title: pr.title,
          author: `@${pr.user.login}`,
          description: pr.body ?? "",
          repoFullName: repo,
          prUrl: pr.html_url,
          serviceId: inferServiceIdFromPath(file.filename, repo),
          filePath: file.filename,
          language: file.language,
          diffCode: file.content,
        });
        results.push(result);
      }
    }

    let aiSummary: string | undefined;
    let aiWalkthrough: Array<{ file: string; summary: string }> = [];
    let aiHighlights: string[] = [];
    let aiIssues: AiReviewIssue[] = [];
    let chunksProcessed = 0;
    let aiRan = false;
    let aiError: string | undefined;
    if (aiBaseUrl && aiModel && aiApiKey && diffFilesForAi.length > 0) {
      aiRan = true;
      try {
        const aiOut = await runAiDiffReview({
          settings: { baseUrl: aiBaseUrl, apiKey: aiApiKey, model: aiModel },
          prTitle: pr.title,
          prBody: pr.body ?? "",
          files: diffFilesForAi,
          config,
          activeFacts: await store.getFacts(),
          activeInvariants: await store.getInvariants(true),
        });
        aiSummary = aiOut.summary;
        aiWalkthrough = aiOut.walkthrough;
        aiHighlights = aiOut.highlights;
        aiIssues = aiOut.issues;
        chunksProcessed = aiOut.chunksProcessed;
      } catch (err) {
        aiError = err instanceof Error ? err.message : "AI review request failed";
      }
    }

    const preMergeChecks = computePreMergeChecks({
      prTitle: pr.title,
      prBody: pr.body,
      files,
      results,
      aiIssues,
      aiRan,
    });
    const fixAllPrompt = buildFixAllPrompt({
      prNumber: pr.number,
      prTitle: pr.title,
      results,
      aiIssues,
    });
    const reviewMeta = {
      filesReviewed: files.length,
      filesIgnored: ignoredFiles.length,
      chunksProcessed: chunksProcessed || 1,
      model: aiRan ? aiModel : undefined,
    };

    const detectDisplayLanguage = (filename: string): EvaluationResult["language"] => {
      const lower = filename.toLowerCase();
      if (lower.endsWith(".ts") || lower.endsWith(".tsx")) return "typescript";
      if (lower.endsWith(".js") || lower.endsWith(".jsx") || lower.endsWith(".mjs")) return "javascript";
      if (lower.endsWith(".java")) return "java";
      if (lower.endsWith(".yml") || lower.endsWith(".yaml")) return "yaml";
      if (lower.endsWith(".rs")) return "rust";
      if (lower.endsWith(".py")) return "python";
      if (lower.endsWith(".go")) return "go";
      return "text";
    };

    // Attach persisted AI review metadata + explicit separation of deterministic proof vs AI advisory recommendation
    for (const r of results) {
      const fileIssues = aiIssues.filter((i) => i.path === r.filePath);
      const detVerdict = r.deterministicVerdict ?? r.verdict;
      const fileMajorAi = fileIssues.filter(
        (i) => i.severity === "CRITICAL" || i.severity === "HIGH"
      );
      r.deterministicVerdict = detVerdict;
      r.reviewRecommendation =
        detVerdict === "BLOCK" || fileMajorAi.length > 0 ? "REQUEST_CHANGES" : "COMMENT";
      r.reviewRecommendationReason =
        detVerdict === "BLOCK"
          ? `Deterministic invariant violation(s): ${r.violations.map((v) => v.invariantCode).join(", ")}`
          : fileMajorAi.length > 0
          ? `AI advisory finding(s) (${fileMajorAi.length} major) — deterministic gate returned ${detVerdict}.`
          : detVerdict === "NEEDS_OWNER_VERIFICATION"
          ? "Paused pending CODEOWNERS verification of unknown/conflicting truth fact(s)."
          : "Zero deterministic invariant violations or major AI findings.";
      r.aiSummary = aiSummary;
      r.aiModel = aiRan ? aiModel : undefined;
      r.aiWalkthrough = aiWalkthrough;
      r.aiHighlights = aiHighlights;
      r.aiIssues = fileIssues.length > 0 ? fileIssues : aiIssues;
      r.preMergeChecks = preMergeChecks;
      r.fixAllPrompt = fixAllPrompt;
      r.reviewMeta = reviewMeta;
      r.ciCheckMarkdown = combineEvaluationMarkdown(
        pr.number,
        pr.title,
        [r],
        aiSummary,
        r.aiIssues,
        aiWalkthrough,
        aiHighlights,
        preMergeChecks,
        fixAllPrompt,
        reviewMeta
      );
      await store.saveEvaluation(r);
    }

    // If the PR had no TS/JS/Java/YAML files for Tree-sitter AST, still persist evaluation records
    // for the changed files so the PR diff + AI review results appear immediately in Overview.
    if (results.length === 0 && files.length > 0) {
      const evaluatedAt = new Date().toISOString();
      for (const file of files.slice(0, 10)) {
        const fileIssues = aiIssues.filter((i) => i.path === file.filename);
        const fileMajorAi = fileIssues.filter(
          (i) => i.severity === "CRITICAL" || i.severity === "HIGH"
        );
        const fallbackEval: EvaluationResult = {
          id: `eval-gh-${pr.number}-${file.filename.replace(/[^a-zA-Z0-9]/g, "-")}`,
          prNumber: pr.number,
          prTitle: pr.title,
          author: `@${pr.user.login}`,
          repoFullName: repo,
          prUrl: pr.html_url,
          serviceId: inferServiceIdFromPath(file.filename, repo),
          filePath: file.filename,
          language: file.language ?? detectDisplayLanguage(file.filename),
          diffCode: file.patch || file.content || "(No text diff available for this file)",
          verdict: "APPROVE",
          deterministicVerdict: "APPROVE",
          reviewRecommendation: fileMajorAi.length > 0 ? "REQUEST_CHANGES" : "COMMENT",
          reviewRecommendationReason:
            fileMajorAi.length > 0
              ? `AI advisory finding(s) (${fileMajorAi.length} major) — no deterministic AST invariant check applied to this file type.`
              : "No blocking invariant or AI review findings.",
          summary:
            aiSummary ||
            `Reviewed ${file.filename} from ${repo}#${pr.number} (${fileIssues.length} AI finding(s)).`,
          aiSummary,
          aiModel: aiRan ? aiModel : undefined,
          aiWalkthrough,
          aiHighlights,
          aiIssues: fileIssues,
          preMergeChecks,
          fixAllPrompt,
          reviewMeta,
          signals: [],
          proofChain:
            fileIssues.length > 0
              ? fileIssues.map((iss) => ({
                  anchor: "C1" as const,
                  title: `${iss.severity}${iss.category ? ` · ${iss.category}` : ""}: ${iss.title}`,
                  detail: iss.comment,
                  evidenceRef: `${iss.path}:${iss.line}`,
                  status:
                    iss.severity === "CRITICAL" || iss.severity === "HIGH"
                      ? ("VIOLATION" as const)
                      : ("ACTION" as const),
                }))
              : [
                  {
                    anchor: "C1" as const,
                    title: aiRan ? `AI Review Complete (${aiModel})` : "Diff Inspected",
                    detail:
                      aiSummary ||
                      "No blocking invariant or AI review issues were detected in this file.",
                    evidenceRef: file.filename,
                    status: "SAFE" as const,
                  },
                ],
          violations: fileIssues
            .filter((i) => i.severity === "CRITICAL" || i.severity === "HIGH")
            .map((iss) => ({
              invariantCode: iss.ruleId ?? "AI-REVIEW",
              invariantName: iss.title,
              severity: iss.severity === "CRITICAL" ? "CRITICAL" : "HIGH",
              filePath: iss.path,
              line: iss.line,
              symbol: iss.path,
              message: iss.title,
              proofSummary: iss.comment,
            })),
          supersededFactsRejected: [],
          epistemicQuestions: [],
          fixPlan: fileIssues
            .map((i) => i.suggestion)
            .filter((s): s is string => Boolean(s)),
          ciCheckMarkdown: combineEvaluationMarkdown(
            pr.number,
            pr.title,
            [],
            aiSummary,
            fileIssues,
            aiWalkthrough,
            aiHighlights,
            preMergeChecks,
            fixAllPrompt,
            reviewMeta
          ),
          evaluatedAt,
        };
        await store.saveEvaluation(fallbackEval);
        results.push(fallbackEval);
      }
    }

    let reviewUrl: string | undefined;
    let inlineCount = 0;
    let postError: string | undefined;
    const repoOwner = repo.split("/")[0]?.toLowerCase() ?? "";
    const isOutsideProfile = Boolean(user?.login && repoOwner !== user.login.toLowerCase());
    const dryRunProtected = Boolean(body.externalPrDryRun && (isOutsideProfile || !user?.login));
    if (body.postComment && token && !dryRunProtected) {
      const inlineComments: Array<{ path: string; line: number; body: string }> = [];
      for (const r of results) {
        for (const v of r.violations) {
          inlineComments.push({
            path: v.filePath,
            line: v.line,
            body: `**[${v.severity} · ${v.invariantCode}] ${v.invariantName}**\n\n${v.proofSummary}`,
          });
        }
      }
      for (const issue of aiIssues) {
        inlineComments.push({
          path: issue.path,
          line: issue.line,
          body: formatInlineCommentBody(issue),
        });
      }

      const summaryBody = combineEvaluationMarkdown(
        pr.number,
        pr.title,
        results,
        aiSummary,
        aiIssues,
        aiWalkthrough,
        aiHighlights,
        preMergeChecks,
        fixAllPrompt,
        reviewMeta
      );
      const deterministicBlock = results.some(
        (r) => (r.deterministicVerdict ?? r.verdict) === "BLOCK"
      );
      const aiMajorIssues = aiIssues.filter(
        (i) => i.severity === "CRITICAL" || i.severity === "HIGH"
      );
      const hasBlock = deterministicBlock || aiMajorIssues.length > 0;

      try {
        const posted = await postGitHubPullRequestReview({
          repoFullName: repo,
          prNumber: pr.number,
          commitSha: pr.head.sha,
          summaryBody,
          inlineComments,
          event: hasBlock ? "REQUEST_CHANGES" : "COMMENT",
          token,
        });
        reviewUrl = posted.reviewUrl;
        inlineCount = posted.inlineCount;
      } catch (err) {
        postError = err instanceof Error ? err.message : "Failed to post PR review to GitHub";
      }
    }

    // Mirror persisted evaluations to Supabase Postgres when authenticated + configured
    const { supabase } = createSupabaseServerClient(request, env);
    if (supabase && user && results.length > 0) {
      const rows = results.map((r) => ({
        id: `${user.id}::${r.id}`,
        user_id: user.id,
        pr_number: r.prNumber,
        pr_title: r.prTitle,
        verdict: r.verdict,
        result_json: r,
        evaluated_at: r.evaluatedAt,
      }));
      await supabase.from("evaluations").upsert(rows, { onConflict: "id" });
    }

    const deterministicVerdict = results.some(
      (r) => (r.deterministicVerdict ?? r.verdict) === "BLOCK"
    )
      ? "BLOCK"
      : results.some((r) => (r.deterministicVerdict ?? r.verdict) === "NEEDS_OWNER_VERIFICATION")
      ? "NEEDS_OWNER_VERIFICATION"
      : "APPROVE";
    const aiMajorCount = aiIssues.filter(
      (i) => i.severity === "CRITICAL" || i.severity === "HIGH"
    ).length;
    const reviewRecommendation =
      deterministicVerdict === "BLOCK" || aiMajorCount > 0 ? "REQUEST_CHANGES" : "COMMENT";
    const reviewRecommendationReason =
      deterministicVerdict === "BLOCK"
        ? "Proven deterministic invariant violation."
        : aiMajorCount > 0
        ? `AI advisory findings (${aiMajorCount} major); deterministic gate returned ${deterministicVerdict}.`
        : deterministicVerdict === "NEEDS_OWNER_VERIFICATION"
        ? "Paused pending owner verification of unknown/conflicting facts."
        : "No blocking violations or major AI findings.";

    return Response.json(
      {
        deterministicVerdict,
        reviewRecommendation,
        reviewRecommendationReason,
        evaluations: results,
        allEvaluations: await store.getRecentEvaluations(50),
        snapshot: await store.getSnapshot(),
        ignoredFiles,
        aiRan,
        aiError,
        aiSummary,
        aiWalkthrough,
        aiHighlights,
        aiIssues,
        reviewUrl,
        inlineCount,
        postError,
      },
      { headers: tenantHeaders }
    );
  } catch (err) {
    const raw = err instanceof Error ? err.message : "";
    const safeMessage = raw.startsWith("GitHub PR fetch failed")
      ? raw.slice(0, 120)
      : "GitHub PR check failed.";
    return Response.json({ error: safeMessage }, { status: 500 });
  }
}
