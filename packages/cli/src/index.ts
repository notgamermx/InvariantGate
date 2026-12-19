#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  TruthGraphStore,
  answerPrCommentQuestion,
  combineEvaluationMarkdown,
  evaluatePullRequest,
  fetchGitHubPullRequest,
  formatInlineCommentBody,
  inferLanguageFromFilename,
  inferServiceIdFromPath,
  ingestRepository,
  loadReviewerConfig,
  postGitHubPullRequestReview,
  postGitHubReplyComment,
  runAiDiffReview,
  shouldIgnoreFile,
  type AiReviewIssue,
  type EvaluationResult,
} from "@invariantgate/core";

function getArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

function hasFlag(args: string[], flag: string): boolean {
  return args.includes(flag);
}

const SAFE_GIT_REF_RX = /^[a-zA-Z0-9._/~^@+-]+$/;

function isSafeGitRef(ref: string): boolean {
  return Boolean(ref) && !ref.startsWith("-") && SAFE_GIT_REF_RX.test(ref);
}

function getLocalChangedFiles(repoRoot: string, baseRef: string, headRef: string): string[] {
  if (!isSafeGitRef(baseRef) || !isSafeGitRef(headRef)) {
    throw new Error("Invalid git ref format.");
  }
  try {
    const out = execFileSync(
      "git",
      ["diff", "--name-only", "--diff-filter=ACM", `${baseRef}...${headRef}`, "--"],
      {
        cwd: repoRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    return out
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0] ?? "help";

  if (command === "help" || command === "--help" || command === "-h") {
    console.log(`InvariantGate CLI — AI + Deterministic System-Invariant PR Reviewer

Usage:
  invariantgate scan [--repo <path>]
      Scan a repository's K8s/Compose YAML, CODEOWNERS, and ADRs into SQLite.

  invariantgate check [--repo <path>] [--github-repo <owner/repo>] [--pr <number>] [--post-review]
      Runs .reviewer.yml ignore rules, Tree-sitter AST checks, and OpenAI-compatible chunked AI review.
      Env vars: GITHUB_TOKEN, AI_BASE_URL, AI_API_KEY, AI_MODEL

  invariantgate reply --github-repo <owner/repo> --pr <number> --comment "<question>"
      Replies to a developer's @invariantgate comment on a GitHub PR.
`);
    process.exit(0);
  }

  const repoRoot = path.resolve(getArg(args, "--repo") ?? process.cwd());
  const { config, sourcePath } = loadReviewerConfig(repoRoot);
  if (sourcePath) {
    console.log(`[InvariantGate] Loaded config from ${sourcePath}`);
  }

  const aiBaseUrl = getArg(args, "--base-url") ?? process.env.AI_BASE_URL ?? config.ai?.baseUrl;
  const aiApiKey = process.env.AI_API_KEY ?? process.env.OPENAI_API_KEY ?? "";
  const aiModel = getArg(args, "--model") ?? process.env.AI_MODEL ?? config.ai?.model;

  if (command === "scan") {
    const store = new TruthGraphStore();
    const summary = await ingestRepository(store, repoRoot);
    console.log(
      `[InvariantGate] Scanned ${summary.scannedFiles} files: ${summary.entitiesUpserted} entities, ${summary.factsUpserted} facts, ${summary.codeownersFound} CODEOWNERS rules.`
    );
    store.close();
    process.exit(0);
  }

  if (command === "reply") {
    const githubRepo = getArg(args, "--github-repo") ?? process.env.GITHUB_REPOSITORY;
    const prNumber = Number(getArg(args, "--pr") ?? process.env.PR_NUMBER ?? 0);
    const commentText = getArg(args, "--comment") ?? process.env.COMMENT_BODY ?? "";
    const token = process.env.GITHUB_TOKEN;

    if (!githubRepo || !prNumber || !token) {
      console.error("[InvariantGate] reply requires --github-repo, --pr, and GITHUB_TOKEN.");
      process.exit(1);
    }
    if (!aiBaseUrl || !aiModel) {
      console.error("[InvariantGate] reply requires AI_BASE_URL and AI_MODEL.");
      process.exit(1);
    }

    const { pr, files } = await fetchGitHubPullRequest(githubRepo, prNumber, token, config.ignore);
    const diffContext = files.map((f) => `### ${f.filename}\n${f.patch}`).join("\n\n");
    const answer = await answerPrCommentQuestion({
      settings: { baseUrl: aiBaseUrl, apiKey: aiApiKey, model: aiModel },
      prTitle: pr.title,
      question: commentText,
      diffContext,
      config,
    });

    const posted = await postGitHubReplyComment(githubRepo, prNumber, answer, token);
    console.log(`[InvariantGate] Replied on PR #${prNumber}: ${posted.commentUrl}`);
    process.exit(0);
  }

  if (command === "check") {
    const store = new TruthGraphStore();
    const scan = await ingestRepository(store, repoRoot);
    console.log(
      `[InvariantGate] Repo truth synced (${scan.entitiesUpserted} entities, ${scan.factsUpserted} facts).`
    );

    const githubRepo = getArg(args, "--github-repo") ?? process.env.GITHUB_REPOSITORY;
    const prNumberRaw = getArg(args, "--pr") ?? process.env.PR_NUMBER;
    const prNumber = prNumberRaw ? Number(prNumberRaw) : 0;
    const token = process.env.GITHUB_TOKEN;
    const postReview = hasFlag(args, "--post-review") || hasFlag(args, "--post-comment");

    const astResults: EvaluationResult[] = [];
    const diffFilesForAi: Array<{ filename: string; patch: string; content?: string }> = [];
    let prTitle = "Local Diff Check";
    let prBody = "";
    let commitSha = "";

    if (githubRepo && prNumber > 0) {
      console.log(`[InvariantGate] Fetching PR #${prNumber} from ${githubRepo}...`);
      const { pr, files, ignoredFiles } = await fetchGitHubPullRequest(
        githubRepo,
        prNumber,
        token,
        config.ignore
      );
      prTitle = pr.title;
      prBody = pr.body ?? "";
      commitSha = pr.head.sha;

      if (ignoredFiles.length > 0) {
        console.log(`[InvariantGate] Ignored ${ignoredFiles.length} file(s) via .reviewer.yml.`);
      }

      for (const file of files) {
        if (file.patch) {
          diffFilesForAi.push({
            filename: file.filename,
            patch: file.patch,
            content: file.content,
          });
        }
        if (file.language && file.content) {
          const res = await evaluatePullRequest(store, {
            prNumber: pr.number,
            title: pr.title,
            author: `@${pr.user.login}`,
            description: pr.body ?? "",
            repoFullName: githubRepo,
            prUrl: pr.html_url,
            serviceId: inferServiceIdFromPath(file.filename, githubRepo),
            filePath: file.filename,
            language: file.language,
            diffCode: file.content,
          });
          astResults.push(res);
        }
      }
    } else {
      const baseRef = getArg(args, "--base") ?? "origin/main";
      const headRef = getArg(args, "--head") ?? "HEAD";
      const changedFiles = getLocalChangedFiles(repoRoot, baseRef, headRef).filter(
        (f) => !shouldIgnoreFile(f, config.ignore)
      );
      for (const relPath of changedFiles) {
        const lang = inferLanguageFromFilename(relPath);
        if (!lang) continue;
        const absPath = path.join(repoRoot, relPath);
        if (!fs.existsSync(absPath)) continue;
        const content = fs.readFileSync(absPath, "utf8");
        const res = await evaluatePullRequest(store, {
          prNumber: prNumber || 1,
          title: prTitle,
          author: "local-dev",
          description: `Git diff ${baseRef}...${headRef}`,
          repoFullName: githubRepo,
          serviceId: inferServiceIdFromPath(relPath, githubRepo),
          filePath: relPath,
          language: lang,
          diffCode: content,
        });
        astResults.push(res);
      }
    }

    // Run OpenAI-compatible chunked AI review when AI_BASE_URL + AI_MODEL (+ key or local Ollama/LM Studio) are configured
    let aiSummary: string | undefined;
    let aiIssues: AiReviewIssue[] = [];
    const isLocalProvider = Boolean(aiBaseUrl && /localhost|127\.0\.0\.1/i.test(aiBaseUrl));
    if (aiBaseUrl && aiModel && (aiApiKey || isLocalProvider) && diffFilesForAi.length > 0) {
      console.log(
        `[InvariantGate] Running OpenAI-compatible chunked review (${aiModel} @ ${aiBaseUrl})...`
      );
      const aiOut = await runAiDiffReview({
        settings: { baseUrl: aiBaseUrl, apiKey: aiApiKey, model: aiModel },
        prTitle,
        prBody,
        files: diffFilesForAi,
        config,
        activeFacts: store.getFacts(),
        activeInvariants: store.getInvariants(true),
      });
      aiSummary = aiOut.summary;
      aiIssues = aiOut.issues;
      console.log(
        `[InvariantGate] AI review processed ${aiOut.chunksProcessed} chunk(s), found ${aiIssues.length} issue(s).`
      );
    }

    // Build inline line comments combining deterministic AST violations + AI issues
    const inlineComments: Array<{ path: string; line: number; body: string }> = [];
    for (const r of astResults) {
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

    const deterministicBlock = astResults.some(
      (r) => (r.deterministicVerdict ?? r.verdict) === "BLOCK"
    );
    const deterministicUnknown = astResults.some(
      (r) => (r.deterministicVerdict ?? r.verdict) === "NEEDS_OWNER_VERIFICATION"
    );
    const aiMajorIssues = aiIssues.filter(
      (i) => i.severity === "CRITICAL" || i.severity === "HIGH"
    );
    const hasBlock = deterministicBlock || aiMajorIssues.length > 0;
    const hasUnknown = deterministicUnknown;

    console.log(
      `[InvariantGate] Deterministic Gate: ${
        deterministicBlock ? "BLOCK" : deterministicUnknown ? "NEEDS_OWNER_VERIFICATION" : "APPROVE"
      } · AI Advisory Major Findings: ${aiMajorIssues.length}`
    );

    if (postReview && githubRepo && prNumber > 0 && token && commitSha) {
      const summaryBody = combineEvaluationMarkdown(
        prNumber,
        prTitle,
        astResults,
        aiSummary,
        aiIssues
      );
      const posted = await postGitHubPullRequestReview({
        repoFullName: githubRepo,
        prNumber,
        commitSha,
        summaryBody,
        inlineComments,
        event: hasBlock ? "REQUEST_CHANGES" : "COMMENT",
        token,
      });
      console.log(
        `[InvariantGate] Posted GitHub PR Review (${posted.inlineCount} inline comments): ${posted.reviewUrl}`
      );
    }

    store.close();
    process.exit(hasBlock || hasUnknown ? 1 : 0);
  }

  console.error(`Unknown command: ${command}`);
  process.exit(1);
}

main().catch((err) => {
  console.error("[InvariantGate] Error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
