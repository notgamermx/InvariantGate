import React, { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { EvaluationResult } from "@invariantgate/core/edge";
import { ArrowUpRight, GitPullRequest, Globe, LayoutGrid, MessageSquare, ShieldCheck } from "lucide-react";
import DiffViewer from "~/components/DiffViewer";
import PrReviewChat from "~/components/PrReviewChat";
import ReviewSummaryCard from "~/components/ReviewSummaryCard";
import TurnstileWidget from "~/components/TurnstileWidget";
import { useAppLayout } from "./_app";

export default function ReviewIndexRoute() {
  const {
    user,
    hasOAuthGitHubToken,
    turnstileSiteKey,
    turnstileEnabled,
    snapshot,
    setSnapshot,
    evaluations,
    setEvaluations,
    selectedEvalId,
    setSelectedEvalId,
    aiBaseUrl,
    aiModel,
    aiApiKey,
    externalPrMode,
    externalPrDryRun,
    externalGitHubToken,
    setNotice,
  } = useAppLayout();

  const [searchParams, setSearchParams] = useSearchParams();
  const isCheckTab = searchParams.get("tab") === "check" || evaluations.length === 0;
  const forceExternalParam = searchParams.get("mode") === "external";

  const selectedEval =
    evaluations.find((e) => e.id === selectedEvalId) ?? evaluations[0] ?? null;

  const [codeDraft, setCodeDraft] = useState<string>(selectedEval?.diffCode ?? "");
  useEffect(() => {
    if (selectedEval) {
      setCodeDraft(selectedEval.diffCode);
    }
  }, [selectedEval?.id]);

  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);

  // GitHub PR Check form
  const [ghRepo, setGhRepo] = useState("");
  const [ghPrNumber, setGhPrNumber] = useState("");
  const [ghToken, setGhToken] = useState("");
  const [postComment, setPostComment] = useState(false);
  const [manualRepoMode, setManualRepoMode] = useState(
    () => forceExternalParam || externalPrMode
  );

  useEffect(() => {
    if (forceExternalParam || externalPrMode) {
      setManualRepoMode(true);
    }
  }, [forceExternalParam, externalPrMode]);

  const normalizedOwner = ghRepo.trim().includes("/")
    ? ghRepo
        .trim()
        .replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, "")
        .split("/")[0]
        ?.toLowerCase() ?? ""
    : "";
  const isExternalRepo =
    manualRepoMode &&
    (!user?.login || (Boolean(normalizedOwner) && normalizedOwner !== user.login.toLowerCase()));
  const dryRunBlockedPost = Boolean(isExternalRepo && externalPrDryRun);
  const [userRepos, setUserRepos] = useState<
    Array<{ id: number; fullName: string; isPrivate: boolean }>
  >([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [repoPulls, setRepoPulls] = useState<
    Array<{ number: number; title: string; state: string; draft: boolean; author: string }>
  >([]);
  const [loadingPulls, setLoadingPulls] = useState(false);

  const [loading, setLoading] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [railSubTab, setRailSubTab] = useState<"chat" | "trace" | "fix" | "comment">("chat");

  // Auto-load signed-in user's GitHub repositories
  useEffect(() => {
    if (!hasOAuthGitHubToken) return;
    let cancelled = false;
    setLoadingRepos(true);
    fetch("/api/github/repos")
      .then((r) => r.json())
      .then((data: any) => {
        if (cancelled) return;
        if (Array.isArray(data.repos)) {
          setUserRepos(data.repos);
          if (data.repos.length > 0 && !ghRepo) {
            setGhRepo(data.repos[0].fullName);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingRepos(false);
      });
    return () => {
      cancelled = true;
    };
  }, [hasOAuthGitHubToken]);

  // Auto-load Pull Requests for selected repository
  useEffect(() => {
    if (!hasOAuthGitHubToken || manualRepoMode || !ghRepo || !/^[^/\s]+\/[^/\s]+$/.test(ghRepo)) {
      setRepoPulls([]);
      return;
    }
    let cancelled = false;
    setLoadingPulls(true);
    fetch(`/api/github/pulls?repo=${encodeURIComponent(ghRepo)}`)
      .then((r) => r.json())
      .then((data: any) => {
        if (cancelled) return;
        if (Array.isArray(data.pulls)) {
          setRepoPulls(data.pulls);
          if (data.pulls.length > 0) {
            setGhPrNumber(String(data.pulls[0].number));
          } else {
            setGhPrNumber("");
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingPulls(false);
      });
    return () => {
      cancelled = true;
    };
  }, [hasOAuthGitHubToken, manualRepoMode, ghRepo]);

  const handleRepoInputChange = (raw: string) => {
    const trimmed = raw.trim();
    const match = trimmed.match(
      /(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s#?]+?)(?:\.git)?(?:\/pull\/(\d+))?(?:[/?#].*)?$/i
    );
    if (match) {
      setGhRepo(`${match[1]}/${match[2]}`);
      if (match[3]) setGhPrNumber(match[3]);
      return;
    }
    setGhRepo(raw);
  };

  const handleSelectEval = (ev: EvaluationResult) => {
    setSelectedEvalId(ev.id);
    setCodeDraft(ev.diffCode);
    setRailSubTab("chat");
    setSearchParams({});
  };

  const handleCheckGitHubPr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ghRepo.trim() || !ghPrNumber.trim()) {
      setNotice({ kind: "error", text: "Select a repository and PR number." });
      return;
    }
    setLoading(true);
    setNotice(null);
    try {
      const useAi = Boolean(aiApiKey.trim() || /localhost|127\.0\.0\.1/i.test(aiBaseUrl));
      const effectiveToken = manualRepoMode
        ? ghToken.trim() || externalGitHubToken.trim() || undefined
        : ghToken.trim() || undefined;
      const effectivePostComment = dryRunBlockedPost ? false : postComment;
      const res = await fetch("/api/github/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repo: ghRepo.trim(),
          prNumber: Number(ghPrNumber),
          token: effectiveToken,
          postComment: effectivePostComment,
          externalPrDryRun,
          aiBaseUrl: useAi ? aiBaseUrl.trim() : undefined,
          aiApiKey: aiApiKey.trim() || undefined,
          aiModel: useAi ? aiModel.trim() : undefined,
          turnstileToken: turnstileToken || undefined,
        }),
      });
      setTurnstileResetSignal((n) => n + 1);
      const data = (await res.json()) as any;
      if (!res.ok) {
        setNotice({ kind: "error", text: data.error ?? "Failed to check GitHub PR" });
        return;
      }
      setSnapshot(data.snapshot);
      setEvaluations(data.allEvaluations ?? []);
      if (data.evaluations?.[0]) {
        setSelectedEvalId(data.evaluations[0].id);
        setCodeDraft(data.evaluations[0].diffCode);
      }
      setSearchParams({});

      const summaryParts = [
        `Checked ${ghRepo}#${ghPrNumber}: ${data.evaluations.length} file(s)`,
        data.aiRan
          ? `AI (${aiModel}): ${data.aiIssues?.length ?? 0} issue(s)`
          : "AST-only (add AI key in Settings for full AI review)",
      ];
      if (data.aiError) summaryParts.push(`AI error: ${data.aiError}`);
      if (data.reviewUrl) {
        summaryParts.push(`Posted inline PR review (${data.inlineCount} comments)`);
      } else if (data.postError) {
        summaryParts.push(`GitHub post failed: ${data.postError}`);
      }
      setNotice({
        kind: data.aiError || data.postError || !data.aiRan ? "error" : "info",
        text: summaryParts.join(" · "),
      });
    } finally {
      setLoading(false);
    }
  };

  const handleRerunCurrentCode = async () => {
    if (!selectedEval) return;
    setLoading(true);
    setNotice(null);
    try {
      const res = await fetch("/api/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pr: {
            prNumber: selectedEval.prNumber,
            title: selectedEval.prTitle,
            author: selectedEval.author,
            description: "",
            repoFullName: selectedEval.repoFullName,
            prUrl: selectedEval.prUrl,
            serviceId: selectedEval.serviceId,
            endpointId: selectedEval.endpointId,
            filePath: selectedEval.filePath,
            language: selectedEval.language,
            diffCode: codeDraft,
          },
        }),
      });
      const data = (await res.json()) as any;
      if (data.snapshot) setSnapshot(data.snapshot);
      if (data.allEvaluations) setEvaluations(data.allEvaluations);
      if (data.evaluation) setSelectedEvalId(data.evaluation.id);
    } finally {
      setLoading(false);
    }
  };

  const handleResolveQuestion = async (
    questionId: string,
    optionId: string,
    ownerHandle: string
  ) => {
    setResolvingId(optionId);
    try {
      const res = await fetch("/api/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId, optionId, actor: ownerHandle }),
      });
      const data = (await res.json()) as any;
      if (data.snapshot) setSnapshot(data.snapshot);
      if (data.resolution?.compiledInvariantCode) {
        setNotice({
          kind: "info",
          text: `Recorded ${ownerHandle}'s decision → compiled rule ${data.resolution.compiledInvariantCode}`,
        });
      }
      if (selectedEval) {
        await handleRerunCurrentCode();
      }
    } finally {
      setResolvingId(null);
    }
  };

  const blockedCount = evaluations.filter((e) => e.verdict === "BLOCK").length;
  const openQuestionsCount = snapshot.openQuestions.length;

  return (
    <div className="flex flex-col flex-1">
      {/* Review Top Sub-Tab Bar */}
      <header className="h-12 px-5 border-b border-[#1E1E23] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-5 h-full">
          <button
            onClick={() => setSearchParams({})}
            className={`h-full inline-flex items-center gap-2 text-[13px] border-b-2 transition ${
              !isCheckTab
                ? "border-[#F97316] text-white font-medium"
                : "border-transparent text-[#8E8E98] hover:text-white"
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            Overview
          </button>
          <button
            onClick={() => setSearchParams({ tab: "check" })}
            className={`h-full inline-flex items-center gap-2 text-[13px] border-b-2 transition ${
              isCheckTab
                ? "border-[#F97316] text-white font-medium"
                : "border-transparent text-[#8E8E98] hover:text-white"
            }`}
          >
            <GitPullRequest className="h-3.5 w-3.5" />
            Check GitHub PR
          </button>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            onClick={() => setSearchParams({ tab: "check" })}
            className="h-7 px-3 rounded-md bg-white text-[#0B0B0D] hover:bg-neutral-200 text-xs font-medium whitespace-nowrap transition"
          >
            Check PR
          </button>
          <Link
            to="/automations"
            className="p-1.5 rounded-md text-[#8E8E98] hover:text-white hover:bg-[#1C1C21] transition"
            title="PR Automations"
          >
            <MessageSquare className="h-4 w-4" />
          </Link>
        </div>
      </header>

      {/* CHECK PR FORM */}
      {isCheckTab ? (
        <div className="p-8 flex flex-col items-center justify-center min-h-[520px]">
          <div className="cr-dot-card w-full max-w-[540px] rounded-2xl border border-[#26262C] p-8 space-y-6 shadow-2xl shadow-black/40">
            <div className="flex flex-col items-center text-center space-y-2.5">
              <div className="h-10 w-10 rounded-xl bg-[#222228] border border-[#303038] flex items-center justify-center">
                <GitPullRequest className="h-4 w-4 text-[#D4D4D8]" />
              </div>
              <h1 className="text-[15px] font-semibold text-white">
                Review a GitHub Pull Request
              </h1>
              <p className="text-[13px] text-[#9A9AA3] max-w-md leading-relaxed">
                Fetches the PR diff, runs deterministic invariant checks against your System Truth
                Graph and <span className="font-mono text-[#D4D4D8]">.reviewer.yml</span>, and
                optionally posts inline review comments.
              </p>
            </div>

            <form onSubmit={handleCheckGitHubPr} className="space-y-3">
              {hasOAuthGitHubToken && (
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#0F0F12] border border-[#24242C]">
                  <button
                    type="button"
                    onClick={() => {
                      setManualRepoMode(false);
                      if (userRepos.length > 0 && !userRepos.some((r) => r.fullName === ghRepo)) {
                        setGhRepo(userRepos[0].fullName);
                      }
                    }}
                    className={`h-7 rounded-md text-xs font-medium transition ${
                      !manualRepoMode
                        ? "bg-[#22222A] text-white"
                        : "text-[#8E8E98] hover:text-white"
                    }`}
                  >
                    My Profile Repos
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManualRepoMode(true);
                      if (userRepos.some((r) => r.fullName === ghRepo)) {
                        setGhRepo("");
                        setGhPrNumber("");
                      }
                    }}
                    className={`h-7 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition ${
                      manualRepoMode
                        ? "bg-[#22222A] text-white"
                        : "text-[#8E8E98] hover:text-white"
                    }`}
                  >
                    <Globe className="h-3 w-3 text-[#F97316]" />
                    External PR
                  </button>
                </div>
              )}

              {hasOAuthGitHubToken && !manualRepoMode ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="inline-flex items-center gap-1.5 text-[#4CC38A] font-mono">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#30A46C]" />
                      Connected as @{user?.login ?? "github"}
                    </span>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-mono text-[#8E8E98]">Repository</label>
                    <select
                      value={ghRepo}
                      onChange={(e) => setGhRepo(e.target.value)}
                      disabled={loadingRepos}
                      className="w-full h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] focus:border-[#52525E] focus:outline-none font-mono text-xs text-white"
                    >
                      {loadingRepos ? (
                        <option value="">Loading your GitHub repositories...</option>
                      ) : userRepos.length === 0 ? (
                        <option value="">No repositories found</option>
                      ) : (
                        userRepos.map((r) => (
                          <option key={r.id} value={r.fullName}>
                            {r.fullName} {r.isPrivate ? "(private)" : "(public)"}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-mono text-[#8E8E98]">Pull Request</label>
                    {repoPulls.length > 0 ? (
                      <select
                        value={ghPrNumber}
                        onChange={(e) => setGhPrNumber(e.target.value)}
                        disabled={loadingPulls}
                        className="w-full h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] focus:border-[#52525E] focus:outline-none font-mono text-xs text-white"
                      >
                        {repoPulls.map((p) => (
                          <option key={p.number} value={String(p.number)}>
                            #{p.number} [{p.state}] {p.title}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="number"
                        placeholder={
                          loadingPulls
                            ? "Loading pull requests..."
                            : "No recent PRs found — enter PR # manually"
                        }
                        value={ghPrNumber}
                        onChange={(e) => setGhPrNumber(e.target.value)}
                        className="w-full h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] focus:border-[#52525E] focus:outline-none font-mono text-xs text-white placeholder-[#5E5E68]"
                      />
                    )}
                  </div>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      type="text"
                      placeholder="owner/repo or https://github.com/owner/repo/pull/123"
                      value={ghRepo}
                      onChange={(e) => handleRepoInputChange(e.target.value)}
                      className="sm:col-span-2 h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] focus:border-[#52525E] focus:outline-none font-mono text-xs text-white placeholder-[#5E5E68]"
                    />
                    <input
                      type="number"
                      placeholder="PR #"
                      value={ghPrNumber}
                      onChange={(e) => setGhPrNumber(e.target.value)}
                      className="h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] focus:border-[#52525E] focus:outline-none font-mono text-xs text-white placeholder-[#5E5E68]"
                    />
                  </div>

                  {manualRepoMode && externalGitHubToken.trim() && (
                    <div className="text-[11px] font-mono text-[#4CC38A] flex items-center justify-between">
                      <span>Using External GitHub Token from Settings (session)</span>
                      <Link to="/settings" className="text-[#8E8E98] hover:text-white underline">
                        Change
                      </Link>
                    </div>
                  )}

                  {!hasOAuthGitHubToken && !externalGitHubToken.trim() && (
                    <div className="space-y-2">
                      <input
                        type="password"
                        placeholder="GITHUB_TOKEN (optional for public repos)"
                        value={ghToken}
                        onChange={(e) => setGhToken(e.target.value)}
                        className="w-full h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] focus:border-[#52525E] focus:outline-none font-mono text-xs text-white placeholder-[#5E5E68]"
                      />
                      <div className="text-center text-[11px] text-[#7E7E87]">
                        Or{" "}
                        <Link to="/login" className="text-white underline hover:text-[#F97316]">
                          sign in with GitHub
                        </Link>{" "}
                        to select your repos directly without any token.
                      </div>
                    </div>
                  )}
                </>
              )}

              {turnstileSiteKey && (
                <div className="pt-1">
                  <TurnstileWidget
                    siteKey={turnstileSiteKey}
                    action="check_pr"
                    resetSignal={turnstileResetSignal}
                    onToken={setTurnstileToken}
                  />
                </div>
              )}

              {!aiApiKey.trim() && (
                <div className="p-2.5 rounded-lg border border-[#F5A524]/35 bg-[#F5A524]/10 text-[11.5px] text-[#F8C568] flex items-start justify-between gap-2">
                  <span>
                    <strong>AI Review is OFF:</strong> No API key is configured. Only deterministic
                    invariant &amp; static security checks will run.
                  </span>
                  <Link
                    to="/settings"
                    className="underline text-white whitespace-nowrap shrink-0 hover:text-[#F97316]"
                  >
                    Add key →
                  </Link>
                </div>
              )}

              {dryRunBlockedPost && (
                <div className="p-2.5 rounded-lg border border-[#30A46C]/35 bg-[#30A46C]/10 text-[11.5px] text-[#8CE0B4] flex items-start justify-between gap-2">
                  <span className="inline-flex items-start gap-1.5">
                    <ShieldCheck className="h-3.5 w-3.5 text-[#4CC38A] shrink-0 mt-0.5" />
                    <span>
                      <strong>External PR Dry-Run Active:</strong> Inspecting this external PR for
                      issues locally only — comments will not be posted to GitHub.
                    </span>
                  </span>
                  <Link
                    to="/settings"
                    className="underline text-white whitespace-nowrap shrink-0 hover:text-[#F97316]"
                  >
                    Settings
                  </Link>
                </div>
              )}

              <div className="flex items-center justify-between pt-1">
                <label
                  className={`inline-flex items-center gap-2 text-xs select-none ${
                    dryRunBlockedPost
                      ? "text-[#6E6E77] cursor-not-allowed"
                      : "text-[#A1A1AA] cursor-pointer"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={dryRunBlockedPost ? false : postComment}
                    disabled={dryRunBlockedPost}
                    onChange={(e) => setPostComment(e.target.checked)}
                    className="rounded border-[#34343E] bg-[#0F0F12] disabled:opacity-40"
                  />
                  Post inline PR review to GitHub
                </label>

                <Link
                  to="/settings"
                  className="text-xs text-[#8E8E98] hover:text-white transition"
                >
                  {aiApiKey ? `AI: ${aiModel}` : "Configure AI Provider →"}
                </Link>
              </div>

              <div className="pt-2 flex justify-center">
                <button
                  type="submit"
                  disabled={loading || (turnstileEnabled && !turnstileToken)}
                  className="h-9 px-5 rounded-lg bg-white hover:bg-neutral-200 text-[#0B0B0D] text-[13px] font-medium transition disabled:opacity-50"
                >
                  {loading ? "Analyzing PR..." : "Run InvariantGate"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : (
        /* OVERVIEW (KPI Strip + Evaluated Files + Diff + Proof Trace) */
        <div className="flex flex-col flex-1">
          <div className="grid grid-cols-2 sm:grid-cols-4 border-b border-[#1E1E23] divide-x divide-[#1E1E23] bg-[#141418]">
            <div className="px-5 py-3">
              <div className="text-[10.5px] font-mono text-[#7E7E87]">FILES CHECKED</div>
              <div className="text-lg font-semibold text-white tabular-nums">
                {evaluations.length}
              </div>
            </div>
            <div className="px-5 py-3">
              <div className="text-[10.5px] font-mono text-[#7E7E87]">BLOCKED</div>
              <div className="text-lg font-semibold text-[#FF8A8E] tabular-nums">
                {blockedCount}
              </div>
            </div>
            <div className="px-5 py-3">
              <div className="text-[10.5px] font-mono text-[#7E7E87]">PENDING C6 TRIAGE</div>
              <div className="text-lg font-semibold text-[#F5A524] tabular-nums">
                {openQuestionsCount}
              </div>
            </div>
            <div className="px-5 py-3">
              <div className="text-[10.5px] font-mono text-[#7E7E87]">APPROVED</div>
              <div className="text-lg font-semibold text-[#4CC38A] tabular-nums">
                {evaluations.filter((e) => e.verdict === "APPROVE").length}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 flex-1">
            <div className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-[#1E1E23] divide-y divide-[#1A1A1F]">
              {evaluations.map((ev) => {
                const active = ev.id === selectedEval?.id;
                const dotColor =
                  ev.verdict === "BLOCK"
                    ? "bg-[#E5484D]"
                    : ev.verdict === "NEEDS_OWNER_VERIFICATION"
                    ? "bg-[#F5A524]"
                    : "bg-[#30A46C]";
                return (
                  <button
                    key={ev.id}
                    onClick={() => handleSelectEval(ev)}
                    className={`w-full text-left px-4 py-3 transition ${
                      active ? "bg-[#1A1A1F]" : "hover:bg-[#16161A]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="inline-flex items-center gap-1.5 font-mono text-xs text-white">
                        <span className={`h-1.5 w-1.5 rounded-full ${dotColor}`} />#{ev.prNumber}
                      </span>
                      <span className="text-[10px] font-mono text-[#7E7E87]">{ev.language}</span>
                    </div>
                    <div className="text-xs font-mono text-[#D4D4D8] truncate">{ev.filePath}</div>
                    <div className="text-[11px] text-[#7E7E87] truncate mt-0.5">{ev.prTitle}</div>
                  </button>
                );
              })}
            </div>

            <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[#1E1E23] p-5 space-y-4">
              {selectedEval && (
                <>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs font-mono text-[#8E8E98]">
                      <span>
                        {selectedEval.repoFullName ?? "local"} #{selectedEval.prNumber} ·{" "}
                        {selectedEval.author}
                      </span>
                      {selectedEval.prUrl && (
                        <a
                          href={selectedEval.prUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#A1A1AA] hover:text-white"
                        >
                          GitHub <ArrowUpRight className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                    <h2 className="text-base font-semibold text-white">{selectedEval.prTitle}</h2>
                  </div>

                  <ReviewSummaryCard evaluation={selectedEval} />

                  <DiffViewer
                    filePath={selectedEval.filePath}
                    language={selectedEval.language}
                    code={codeDraft}
                    evaluation={selectedEval}
                    loading={loading}
                    onChangeCode={setCodeDraft}
                    onRun={handleRerunCurrentCode}
                  />
                </>
              )}
            </div>

            <div className="lg:col-span-4 flex flex-col">
              {selectedEval && (
                <>
                  <div className="p-4 border-b border-[#1E1E23] space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            selectedEval.verdict === "BLOCK"
                              ? "bg-[#E5484D]"
                              : selectedEval.verdict === "NEEDS_OWNER_VERIFICATION"
                              ? "bg-[#F5A524]"
                              : "bg-[#30A46C]"
                          }`}
                        />
                        {selectedEval.verdict}
                      </span>
                      <span className="text-[11px] font-mono text-[#7E7E87]">
                        {selectedEval.signals.length} signals
                      </span>
                    </div>
                    <p className="text-xs text-[#A1A1AA] leading-relaxed">{selectedEval.summary}</p>
                  </div>

                  {selectedEval.epistemicQuestions.length > 0 && (
                    <div className="p-4 border-b border-[#1E1E23] bg-[#16161A] space-y-3">
                      {selectedEval.epistemicQuestions.map((q) => (
                        <div key={q.id} className="space-y-2.5">
                          <div className="flex items-center justify-between text-[11px] font-mono">
                            <span className="text-[#F5A524]">C6 · OWNER VERIFICATION</span>
                            <span className="text-[#A1A1AA]">{q.ownerHandle}</span>
                          </div>
                          <p className="text-xs font-medium text-white">{q.question}</p>
                          <div className="space-y-2">
                            {q.options.map((opt) => (
                              <button
                                key={opt.id}
                                disabled={resolvingId !== null}
                                onClick={() => handleResolveQuestion(q.id, opt.id, q.ownerHandle)}
                                className="w-full text-left p-2.5 rounded-lg border border-[#2A2A32] bg-[#111114] hover:border-white transition space-y-1 disabled:opacity-50"
                              >
                                <div className="text-xs font-medium text-white">{opt.label}</div>
                                <div className="text-[11px] text-[#8E8E98]">{opt.description}</div>
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="px-4 border-b border-[#1E1E23] flex items-center gap-4 text-xs overflow-x-auto">
                    {[
                      { id: "chat", label: "Chat" },
                      { id: "trace", label: `Proof Trace (${selectedEval.proofChain.length})` },
                      { id: "fix", label: `Fix Plan (${selectedEval.fixPlan.length})` },
                      { id: "comment", label: "PR Comment" },
                    ].map((st) => (
                      <button
                        key={st.id}
                        onClick={() =>
                          setRailSubTab(st.id as "chat" | "trace" | "fix" | "comment")
                        }
                        className={`py-2.5 border-b-2 whitespace-nowrap transition ${
                          railSubTab === st.id
                            ? "border-[#F97316] text-white font-medium"
                            : "border-transparent text-[#8E8E98] hover:text-white"
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>

                  <div className="p-4 flex-1 overflow-y-auto flex flex-col">
                    {railSubTab === "chat" && (
                      <PrReviewChat
                        evaluation={selectedEval}
                        aiBaseUrl={aiBaseUrl}
                        aiModel={aiModel}
                        aiApiKey={aiApiKey}
                      />
                    )}

                    {railSubTab === "trace" && (
                      <ol className="relative border-l border-[#26262C] ml-2 space-y-4">
                        {selectedEval.proofChain.map((step, i) => (
                          <li key={i} className="pl-4 relative">
                            <span
                              className={`absolute -left-[4.5px] top-1.5 h-2 w-2 rounded-full ${
                                step.status === "VIOLATION"
                                  ? "bg-[#E5484D]"
                                  : step.status === "UNKNOWN"
                                  ? "bg-[#F5A524]"
                                  : step.status === "SAFE"
                                  ? "bg-[#30A46C]"
                                  : "bg-[#8E8E98]"
                              }`}
                            />
                            <div className="flex items-center justify-between text-[10.5px] font-mono text-[#7E7E87]">
                              <span>{step.anchor}</span>
                              {step.evidenceRef && (
                                <span className="truncate max-w-[180px]">{step.evidenceRef}</span>
                              )}
                            </div>
                            <div className="text-xs font-medium text-white mt-0.5">
                              {step.title}
                            </div>
                            <p className="text-[11.5px] text-[#9A9AA3] mt-1 leading-relaxed">
                              {step.detail}
                            </p>
                          </li>
                        ))}
                      </ol>
                    )}

                    {railSubTab === "fix" && (
                      <div className="text-xs text-[#D4D4D8]">
                        {selectedEval.fixPlan.length === 0 ? (
                          <p className="text-[#8E8E98]">No remediation required.</p>
                        ) : (
                          <ol className="list-decimal list-inside space-y-2">
                            {selectedEval.fixPlan.map((step, idx) => (
                              <li key={idx}>{step}</li>
                            ))}
                          </ol>
                        )}
                      </div>
                    )}

                    {railSubTab === "comment" && (
                      <pre className="text-[11px] font-mono text-[#B5B5BE] bg-[#0D0D10] border border-[#222227] rounded-lg p-3 whitespace-pre-wrap">
                        {selectedEval.ciCheckMarkdown}
                      </pre>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
