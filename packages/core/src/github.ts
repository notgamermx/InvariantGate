import type { AiReviewIssue, AiWalkthroughEntry } from "./aiReviewer.js";
import { DEFAULT_IGNORE_PATTERNS, shouldIgnoreFile } from "./reviewerConfigPure.js";
import type { EvaluationResult, PreMergeCheck, PullRequestInput } from "./types.js";

export interface GitHubPrFile {
  filename: string;
  status: string;
  raw_url: string;
  patch?: string;
}

export interface GitHubPrMetadata {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  user: { login: string };
  head: { sha: string; ref: string };
  base: { sha: string; ref: string };
}

export interface FetchedPrFile {
  filename: string;
  language: PullRequestInput["language"] | null;
  content: string;
  patch: string;
}

export function inferLanguageFromFilename(
  filename: string
): PullRequestInput["language"] | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".ts") || lower.endsWith(".tsx")) return "typescript";
  if (lower.endsWith(".js") || lower.endsWith(".jsx") || lower.endsWith(".mjs")) return "javascript";
  if (lower.endsWith(".java")) return "java";
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return "yaml";
  return null;
}

export function inferServiceIdFromPath(filename: string, repoFullName?: string): string {
  const normalized = filename.replace(/\\/g, "/");
  const match = normalized.match(/^(?:services|apps|packages)\/([^/]+)\//);
  if (match) return `svc:${match[1]}`;
  if (repoFullName) {
    const repoName = repoFullName.split("/")[1] ?? repoFullName;
    return `svc:${repoName}`;
  }
  return "svc:repository";
}

const GITHUB_FETCH_TIMEOUT_MS = 20_000;

/**
 * Strips potentially dangerous raw HTML tags and neutralizes unsolicited @mentions
 * from AI-generated text before posting to GitHub PR reviews/comments.
 */
export function sanitizeGitHubMarkdown(text: string): string {
  return text
    .replace(/<\s*\/?\s*(?:script|iframe|object|embed|style|link|meta|form)[^>]*>/gi, "")
    .replace(/on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(^|[\s(])@([a-zA-Z0-9_-]+)/g, "$1`@$2`");
}

function ghHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "InvariantGate/0.1.0",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function fetchGitHubPullRequest(
  repoFullName: string,
  prNumber: number,
  token?: string,
  ignorePatterns: string[] = DEFAULT_IGNORE_PATTERNS
): Promise<{
  pr: GitHubPrMetadata;
  files: FetchedPrFile[];
  ignoredFiles: string[];
}> {
  const headers = ghHeaders(token);
  const [prRes, filesRes] = await Promise.all([
    fetch(`https://api.github.com/repos/${repoFullName}/pulls/${prNumber}`, {
      headers,
      signal: AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS),
    }),
    fetch(`https://api.github.com/repos/${repoFullName}/pulls/${prNumber}/files?per_page=100`, {
      headers,
      signal: AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS),
    }),
  ]);
  if (!prRes.ok) {
    const errText = await prRes.text();
    throw new Error(`GitHub PR fetch failed (${prRes.status}): ${errText}`);
  }
  if (!filesRes.ok) {
    const errText = await filesRes.text();
    throw new Error(`GitHub PR files fetch failed (${filesRes.status}): ${errText}`);
  }

  const [pr, rawFiles] = (await Promise.all([prRes.json(), filesRes.json()])) as [
    GitHubPrMetadata,
    GitHubPrFile[],
  ];

  const ignoredFiles: string[] = [];
  const candidateFiles: GitHubPrFile[] = [];

  for (const f of rawFiles) {
    if (f.status === "removed") continue;
    if (shouldIgnoreFile(f.filename, ignorePatterns)) {
      ignoredFiles.push(f.filename);
      continue;
    }
    candidateFiles.push(f);
  }

  // Fetch file contents concurrently in bounded batches of 8
  const fetchedFiles: FetchedPrFile[] = [];
  const BATCH_SIZE = 8;
  for (let i = 0; i < candidateFiles.length; i += BATCH_SIZE) {
    const batch = candidateFiles.slice(i, i + BATCH_SIZE);
    const batchResults = await Promise.all(
      batch.map(async (f): Promise<FetchedPrFile | null> => {
        const lang = inferLanguageFromFilename(f.filename);
        const patch = f.patch ?? "";
        let content = "";
        if (lang) {
          const contentRes = await fetch(
            `https://api.github.com/repos/${repoFullName}/contents/${encodeURIComponent(f.filename)}?ref=${encodeURIComponent(pr.head.sha)}`,
            {
              headers: {
                ...headers,
                Accept: "application/vnd.github.raw+json",
              },
              signal: AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS),
            }
          );
          if (contentRes.ok) {
            content = await contentRes.text();
          }
        }
        if (lang || patch) {
          return { filename: f.filename, language: lang, content, patch };
        }
        return null;
      })
    );
    for (const item of batchResults) {
      if (item) fetchedFiles.push(item);
    }
  }

  return { pr, files: fetchedFiles, ignoredFiles };
}

export async function postOrUpdateGitHubComment(
  repoFullName: string,
  prNumber: number,
  body: string,
  token: string
): Promise<{ commentUrl: string; updated: boolean }> {
  const headers = ghHeaders(token);
  const marker = "<!-- invariantgate-check -->";
  const finalBody = body.includes(marker) ? body : `${marker}\n${body}`;

  const listRes = await fetch(
    `https://api.github.com/repos/${repoFullName}/issues/${prNumber}/comments?per_page=50`,
    { headers, signal: AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS) }
  );
  if (listRes.ok) {
    const comments = (await listRes.json()) as Array<{
      id: number;
      body?: string;
      html_url: string;
    }>;
    const existing = comments.find((c) => c.body?.includes(marker));
    if (existing) {
      const patchRes = await fetch(
        `https://api.github.com/repos/${repoFullName}/issues/comments/${existing.id}`,
        {
          method: "PATCH",
          headers: { ...headers, "Content-Type": "application/json" },
          signal: AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS),
          body: JSON.stringify({ body: finalBody }),
        }
      );
      if (!patchRes.ok) {
        throw new Error(`Failed to update GitHub comment (${patchRes.status})`);
      }
      const updated = (await patchRes.json()) as { html_url: string };
      return { commentUrl: updated.html_url, updated: true };
    }
  }

  const createRes = await fetch(
    `https://api.github.com/repos/${repoFullName}/issues/${prNumber}/comments`,
    {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS),
      body: JSON.stringify({ body: finalBody }),
    }
  );
  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Failed to post GitHub comment (${createRes.status}): ${errText}`);
  }
  const created = (await createRes.json()) as { html_url: string };
  return { commentUrl: created.html_url, updated: false };
}

/**
 * Posts a GitHub Pull Request Review with a summary body + exact inline line comments
 * on the changed lines of the PR.
 */
export async function postGitHubPullRequestReview(params: {
  repoFullName: string;
  prNumber: number;
  commitSha: string;
  summaryBody: string;
  inlineComments: Array<{ path: string; line: number; body: string }>;
  event?: "COMMENT" | "REQUEST_CHANGES" | "APPROVE";
  token: string;
}): Promise<{ reviewUrl: string; inlineCount: number }> {
  const headers = ghHeaders(params.token);
  const payload = {
    commit_id: params.commitSha,
    body: params.summaryBody,
    event: params.event ?? "COMMENT",
    comments: params.inlineComments.map((c) => ({
      path: c.path,
      line: c.line,
      side: "RIGHT",
      body: c.body,
    })),
  };

  const res = await fetch(
    `https://api.github.com/repos/${params.repoFullName}/pulls/${params.prNumber}/reviews`,
    {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS),
      body: JSON.stringify(payload),
    }
  );

  if (!res.ok) {
    // Fallback: if a line number was outside the diff hunk, post the summary comment instead of failing
    const errText = await res.text();
    if (res.status === 422 && params.inlineComments.length > 0) {
      const fallbackBody = [
        params.summaryBody,
        "",
        "### Line Findings",
        ...params.inlineComments.map((c) => `- \`${c.path}:${c.line}\` — ${c.body}`),
      ].join("\n");
      const posted = await postOrUpdateGitHubComment(
        params.repoFullName,
        params.prNumber,
        fallbackBody,
        params.token
      );
      return { reviewUrl: posted.commentUrl, inlineCount: 0 };
    }
    throw new Error(`GitHub PR review post failed (${res.status}): ${errText}`);
  }

  const created = (await res.json()) as { html_url: string };
  return { reviewUrl: created.html_url, inlineCount: params.inlineComments.length };
}

export async function postGitHubReplyComment(
  repoFullName: string,
  prNumber: number,
  body: string,
  token: string
): Promise<{ commentUrl: string }> {
  const headers = ghHeaders(token);
  const res = await fetch(
    `https://api.github.com/repos/${repoFullName}/issues/${prNumber}/comments`,
    {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS),
      body: JSON.stringify({ body: sanitizeGitHubMarkdown(body) }),
    }
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub reply comment failed (${res.status}): ${errText}`);
  }
  const created = (await res.json()) as { html_url: string };
  return { commentUrl: created.html_url };
}

export function formatInlineCommentBody(issue: AiReviewIssue): string {
  const badge =
    issue.severity === "CRITICAL"
      ? "🔴"
      : issue.severity === "HIGH"
      ? "🟠"
      : issue.severity === "MEDIUM"
      ? "🟡"
      : "🔵";
  const levelLabel =
    issue.severity === "CRITICAL"
      ? "Critical"
      : issue.severity === "HIGH"
      ? "Major"
      : issue.severity === "MEDIUM"
      ? "Minor"
      : "Info";
  const tag = [levelLabel, issue.category, issue.ruleId].filter(Boolean).join(" · ");
  const safeTitle = sanitizeGitHubMarkdown(issue.title);
  const safeComment = sanitizeGitHubMarkdown(issue.comment);
  const safeSuggestion = issue.suggestion ? sanitizeGitHubMarkdown(issue.suggestion) : undefined;
  const fixPrompt = [
    `Fix this issue in \`${issue.path}\` around line ${issue.line}:`,
    `Problem: ${safeTitle} — ${safeComment}`,
    ...(safeSuggestion ? [`Suggested approach: ${safeSuggestion}`] : []),
    "Keep changes minimal and preserve existing tests.",
  ].join("\n");

  const parts = [
    `${badge} **${tag}**`,
    "",
    `**${safeTitle}**`,
    "",
    safeComment,
  ];
  if (safeSuggestion) {
    parts.push("", "**Suggested fix:**", safeSuggestion);
  }
  parts.push(
    "",
    "<details>",
    "<summary>🤖 Prompt to fix issue</summary>",
    "",
    "```text",
    fixPrompt,
    "```",
    "",
    "</details>"
  );
  return parts.join("\n");
}

export function computePreMergeChecks(params: {
  prTitle: string;
  prBody?: string | null;
  files: Array<{ filename: string; patch?: string }>;
  results: EvaluationResult[];
  aiIssues: AiReviewIssue[];
  aiRan?: boolean;
}): PreMergeCheck[] {
  const checks: PreMergeCheck[] = [];

  // 1. System Invariants & Deterministic AST Gate
  const invariantViolations = params.results.flatMap((r) => r.violations);
  const openEpistemic = params.results.flatMap((r) => r.epistemicQuestions);
  if (invariantViolations.length > 0) {
    checks.push({
      id: "system-invariants",
      name: "System Invariants (C1–C4)",
      status: "FAIL",
      detail: `${invariantViolations.length} blocking invariant violation(s): ${invariantViolations
        .map((v) => v.invariantCode)
        .join(", ")}`,
    });
  } else if (openEpistemic.length > 0) {
    checks.push({
      id: "system-invariants",
      name: "System Invariants (C6 Epistemic Gate)",
      status: "WARN",
      detail: `${openEpistemic.length} unknown system property awaiting CODEOWNERS verification.`,
    });
  } else {
    checks.push({
      id: "system-invariants",
      name: "System Invariants (C1–C6)",
      status: "PASS",
      detail: "Zero deterministic invariant violations detected.",
    });
  }

  // 2. AI Deep Code Review Status
  if (params.aiRan === false) {
    checks.push({
      id: "ai-review-status",
      name: "AI Deep Code Review",
      status: "WARN",
      detail:
        "Skipped — no AI API key configured. Only deterministic static/invariant checks ran. Configure a key in Settings for full AI review.",
    });
  }

  // 3. Major AI Review Findings
  const majorIssues = params.aiIssues.filter(
    (i) => i.severity === "CRITICAL" || i.severity === "HIGH"
  );
  checks.push({
    id: "ai-major-findings",
    name: "Critical / Major Code Findings",
    status: majorIssues.length > 0 ? "FAIL" : "PASS",
    detail:
      majorIssues.length > 0
        ? `${majorIssues.length} major issue(s) require attention before merge.`
        : "No critical or high-severity review findings.",
  });

  // 3. Test Coverage Check
  const hasTests = params.files.some(
    (f) =>
      /(?:^|\/)(?:tests?|__tests__|spec)\//i.test(f.filename) ||
      /\.(?:test|spec)\.[a-z]+$/i.test(f.filename) ||
      (f.patch ? /#\[test\]|\bdescribe\(|\bit\(|\btest\(|\bdef test_|\bfunc Test/i.test(f.patch) : false)
  );
  checks.push({
    id: "test-coverage",
    name: "Test Coverage",
    status: hasTests ? "PASS" : "WARN",
    detail: hasTests
      ? "PR includes unit/integration test changes."
      : "No new or updated tests detected in this PR diff.",
  });

  // 4. PR Description Check
  const bodyLen = (params.prBody ?? "").trim().length;
  checks.push({
    id: "pr-description",
    name: "PR Description & Context",
    status: bodyLen >= 20 ? "PASS" : "WARN",
    detail:
      bodyLen >= 20
        ? "Pull request includes context and description."
        : "PR description is empty or very short — add context for reviewers.",
  });

  return checks;
}

export function buildFixAllPrompt(params: {
  prNumber: number;
  prTitle: string;
  results: EvaluationResult[];
  aiIssues: AiReviewIssue[];
}): string {
  const lines: string[] = [
    `Fix all review findings in PR #${params.prNumber} ("${params.prTitle}"):`,
    "",
  ];

  let idx = 1;
  for (const r of params.results) {
    for (const v of r.violations) {
      lines.push(
        `${idx++}. [${v.severity} · ${v.invariantCode}] ${v.filePath}:${v.line} — ${v.invariantName}`,
        `   Problem: ${v.proofSummary}`,
        ""
      );
    }
  }

  for (const iss of params.aiIssues) {
    lines.push(
      `${idx++}. [${iss.severity}${iss.category ? ` · ${iss.category}` : ""}] ${iss.path}:${iss.line} — ${iss.title}`,
      `   Problem: ${iss.comment}`,
      ...(iss.suggestion ? [`   Suggested fix: ${iss.suggestion}`] : []),
      ""
    );
  }

  if (idx === 1) {
    return `PR #${params.prNumber} ("${params.prTitle}") has no blocking issues to fix. Review the walkthrough and verify tests pass before merging.`;
  }

  lines.push("Apply minimal, clean fixes for each item above and re-run the test suite.");
  return lines.join("\n");
}

export function combineEvaluationMarkdown(
  prNumber: number,
  prTitle: string,
  results: EvaluationResult[],
  aiSummary?: string,
  aiIssues?: AiReviewIssue[],
  aiWalkthrough?: AiWalkthroughEntry[],
  aiHighlights?: string[],
  preMergeChecks?: PreMergeCheck[],
  fixAllPrompt?: string,
  reviewMeta?: { filesReviewed: number; filesIgnored: number; chunksProcessed?: number; model?: string }
): string {
  const issues = aiIssues ?? [];
  const majorIssues = issues.filter((i) => i.severity === "CRITICAL" || i.severity === "HIGH");
  const minorIssues = issues.filter((i) => i.severity === "MEDIUM" || i.severity === "LOW");
  const invariantViolations = results.flatMap((r) => r.violations);
  const totalMajor = majorIssues.length + invariantViolations.length;
  const totalMinor = minorIssues.length;

  const checks = preMergeChecks ?? [];
  const failedChecks = checks.filter((c) => c.status === "FAIL").length;
  const warnChecks = checks.filter((c) => c.status === "WARN").length;

  const deterministicBlock = results.some((r) => (r.deterministicVerdict ?? r.verdict) === "BLOCK");
  const deterministicUnknown = results.some(
    (r) => (r.deterministicVerdict ?? r.verdict) === "NEEDS_OWNER_VERIFICATION"
  );
  const hasBlock = deterministicBlock || majorIssues.length > 0;
  const deterministicLabel = deterministicBlock
    ? `BLOCK (${invariantViolations.length} proven violation(s))`
    : deterministicUnknown
    ? "NEEDS_OWNER_VERIFICATION (C6 epistemic escalation)"
    : "APPROVE (zero deterministic violations)";
  const aiLabel = !reviewMeta?.model
    ? "⚠️ Skipped (no AI API key configured — only deterministic checks ran)"
    : issues.length === 0
    ? "0 advisory findings"
    : `${majorIssues.length} major, ${minorIssues.length} minor advisory finding(s) (non-proof)`;
  const overall = deterministicBlock
    ? "🚫 **CHANGES REQUESTED** — Proven Deterministic Invariant Violation"
    : deterministicUnknown
    ? "⚠️ **PAUSED (NEEDS OWNER VERIFICATION)** — Epistemic Confidence Gate (C6)"
    : majorIssues.length > 0
    ? "🟠 **CHANGES REQUESTED (AI Advisory)** — Major AI Review Finding(s); Zero Deterministic Invariant Violations"
    : "✅ **APPROVED** — All Checked Files Satisfy System Invariants";

  const lines = [
    "<!-- invariantgate-check -->",
    `## Review comments — PR #${prNumber}: ${prTitle}`,
    overall,
    "",
    `- **Deterministic Gate:** ${deterministicLabel}`,
    `- **AI Advisory Findings:** ${aiLabel}`,
    "",
  ];

  // CodeRabbit-style Inline Comments collapsible groups
  lines.push("**Inline Comments**", "");
  lines.push(
    `<details>`,
    `<summary>🟠 <strong>Major</strong> · ${totalMajor}</summary>`,
    ""
  );
  if (totalMajor === 0) {
    lines.push("_No major issues found._");
  } else {
    for (const v of invariantViolations) {
      lines.push(`- **[\`${v.invariantCode}\`] \`${v.filePath}:${v.line}\` — ${v.invariantName}**: ${v.proofSummary}`);
    }
    for (const iss of majorIssues) {
      lines.push(
        `- **[\`${iss.severity}\`] \`${iss.path}:${iss.line}\` — ${sanitizeGitHubMarkdown(iss.title)}**: ${sanitizeGitHubMarkdown(iss.comment)}`
      );
    }
  }
  lines.push("", `</details>`, "");

  lines.push(
    `<details>`,
    `<summary>🟡 <strong>Minor</strong> · ${totalMinor}</summary>`,
    ""
  );
  if (totalMinor === 0) {
    lines.push("_No minor issues found._");
  } else {
    for (const iss of minorIssues) {
      lines.push(
        `- **[\`${iss.severity}\`] \`${iss.path}:${iss.line}\` — ${sanitizeGitHubMarkdown(iss.title)}**: ${sanitizeGitHubMarkdown(iss.comment)}`
      );
    }
  }
  lines.push("", `</details>`, "");

  const mergeRisk =
    totalMajor > 0 ? "🔴 **High**" : totalMinor > 0 || deterministicUnknown ? "🟠 **Medium**" : "🟢 **Low**";
  const archRisk =
    invariantViolations.length > 0
      ? "🔴 **High** (deterministic invariant violation)"
      : deterministicUnknown
      ? "🟠 **Medium** (unverified system assumption)"
      : "🟢 **Low**";

  lines.push(`- **Merge Risk:** ${mergeRisk}`);
  lines.push(`- **Architecture Risk:** ${archRisk}`, "");

  // Pre-merge checks collapsible block
  if (checks.length > 0) {
    const badge =
      failedChecks > 0
        ? `❌ ${failedChecks}`
        : warnChecks > 0
        ? `⚠️ ${warnChecks}`
        : `✅ ${checks.length}`;
    lines.push(`<details>`, `<summary><strong>Pre-merge checks:</strong> ${badge}</summary>`, "");
    for (const c of checks) {
      const icon = c.status === "PASS" ? "✅" : c.status === "FAIL" ? "❌" : "⚠️";
      lines.push(`- ${icon} **${c.name}**: ${c.detail}`);
    }
    lines.push("", `</details>`, "");
  }

  // Prompt to fix all issues collapsible block
  if (fixAllPrompt) {
    lines.push(
      `<details>`,
      `<summary>🤖 <strong>Prompt to fix all issues</strong></summary>`,
      "",
      "```text",
      fixAllPrompt,
      "```",
      "",
      `</details>`,
      ""
    );
  }

  if (aiSummary) {
    lines.push("### Walkthrough", sanitizeGitHubMarkdown(aiSummary), "");
  }

  if (aiWalkthrough && aiWalkthrough.length > 0) {
    lines.push("### Changes", "| File | Summary |", "| :--- | :--- |");
    for (const w of aiWalkthrough) {
      lines.push(`| \`${w.file}\` | ${sanitizeGitHubMarkdown(w.summary).replace(/\|/g, "\\|")} |`);
    }
    lines.push("");
  }

  if (aiHighlights && aiHighlights.length > 0) {
    lines.push("### Key Highlights");
    for (const h of aiHighlights) {
      lines.push(`- ${sanitizeGitHubMarkdown(h)}`);
    }
    lines.push("");
  }

  // Review info collapsible block
  if (reviewMeta) {
    lines.push(
      `<details>`,
      `<summary>ℹ️ <strong>Review info</strong></summary>`,
      "",
      `- **Model:** \`${reviewMeta.model ?? "Tree-sitter AST only"}\``,
      `- **Files reviewed:** ${reviewMeta.filesReviewed}`,
      `- **Files ignored (.reviewer.yml):** ${reviewMeta.filesIgnored}`,
      ...(reviewMeta.chunksProcessed ? [`- **Diff chunks processed:** ${reviewMeta.chunksProcessed}`] : []),
      "",
      `</details>`,
      ""
    );
  }

  lines.push("_Tip: Reply `@invariantgate explain this` on this PR for follow-up explanations._");
  return lines.join("\n");
}
