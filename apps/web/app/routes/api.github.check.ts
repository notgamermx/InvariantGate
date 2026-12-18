import type { ActionFunctionArgs } from "react-router";
import {
  buildFixAllPrompt,
  combineEvaluationMarkdown,
  computePreMergeChecks,
  evaluatePullRequest,
  fetchGitHubPullRequest,
  formatInlineCommentBody,
  inferServiceIdFromPath,
  loadReviewerConfig,
  postGitHubPullRequestReview,
  runAiDiffReview,
  type AiReviewIssue,
  type EvaluationResult,
} from "@invariantgate/core";
import { getStore } from "~/lib/store.server";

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

export async function action({ request }: ActionFunctionArgs) {
  try {
    const body = (await request.json()) as {
      repo?: string;
      prNumber?: number;
      token?: string;
      postComment?: boolean;
      aiBaseUrl?: string;
      aiApiKey?: string;
      aiModel?: string;
    };

    const { repo, prNumber } = normalizeGitHubTarget(body.repo, body.prNumber);
    const token = body.token?.trim() || process.env.GITHUB_TOKEN;

    if (!repo || !/^[^/\s]+\/[^/\s]+$/.test(repo) || !Number.isInteger(prNumber) || prNumber <= 0) {
      return Response.json(
        { error: "Provide a valid GitHub repository (owner/repo or GitHub URL) and PR number." },
        { status: 400 }
      );
    }

    const store = getStore();
    const { config } = loadReviewerConfig(process.cwd());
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
        const result = await evaluatePullRequest(store, {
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

    const aiBaseUrl = body.aiBaseUrl?.trim() || process.env.AI_BASE_URL || "";
    const aiApiKey = body.aiApiKey?.trim() || process.env.AI_API_KEY || "";
    const aiModel = body.aiModel?.trim() || process.env.AI_MODEL || "";
    const isLocalProvider = /localhost|127\.0\.0\.1/i.test(aiBaseUrl);

    let aiSummary: string | undefined;
    let aiWalkthrough: Array<{ file: string; summary: string }> = [];
    let aiHighlights: string[] = [];
    let aiIssues: AiReviewIssue[] = [];
    let chunksProcessed = 0;
    let aiRan = false;
    let aiError: string | undefined;
    if (aiBaseUrl && aiModel && (aiApiKey || isLocalProvider) && diffFilesForAi.length > 0) {
      aiRan = true;
      try {
        const aiOut = await runAiDiffReview({
          settings: { baseUrl: aiBaseUrl, apiKey: aiApiKey, model: aiModel },
          prTitle: pr.title,
          prBody: pr.body ?? "",
          files: diffFilesForAi,
          config,
          activeFacts: store.getFacts(),
          activeInvariants: store.getInvariants(true),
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

    // Attach persisted AI review metadata to AST-evaluated results as well
    for (const r of results) {
      const fileIssues = aiIssues.filter((i) => i.path === r.filePath);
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
      store.saveEvaluation(r);
    }

    // If the PR had no TS/JS/Java/YAML files for Tree-sitter AST, still persist evaluation records
    // for the changed files so the PR diff + AI review results appear immediately in Overview.
    if (results.length === 0 && files.length > 0) {
      const evaluatedAt = new Date().toISOString();
      for (const file of files.slice(0, 10)) {
        const fileIssues = aiIssues.filter((i) => i.path === file.filename);
        const hasBlock = fileIssues.some(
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
          verdict: hasBlock ? "BLOCK" : "APPROVE",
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
        store.saveEvaluation(fallbackEval);
        results.push(fallbackEval);
      }
    }

    let reviewUrl: string | undefined;
    let inlineCount = 0;
    let postError: string | undefined;
    if (body.postComment && token) {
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
      const hasBlock =
        results.some((r) => r.verdict === "BLOCK") ||
        aiIssues.some((i) => i.severity === "CRITICAL" || i.severity === "HIGH");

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

    return Response.json({
      evaluations: results,
      allEvaluations: store.getRecentEvaluations(50),
      snapshot: store.getSnapshot(),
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
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "GitHub PR check failed";
    return Response.json({ error: message }, { status: 500 });
  }
}
