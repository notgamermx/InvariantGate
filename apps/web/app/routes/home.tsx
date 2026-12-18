import React, { useEffect, useState } from "react";
import { Form, Link, useLoaderData } from "react-router";
import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import type {
  EvaluationResult,
  ReviewerConfig,
  TruthGraphSnapshot,
} from "@invariantgate/core/edge";
import {
  Activity,
  ArrowUpRight,
  Bot,
  FolderSearch,
  GitPullRequest,
  Github,
  HelpCircle,
  LayoutGrid,
  LogOut,
  MessageSquare,
  PanelLeft,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Terminal,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { getD1Store } from "~/lib/d1-store.server";
import {
  getAuthUser,
  getGitHubTokenFromCookie,
  isSupabaseConfigured,
  type SupabaseEnv,
} from "~/lib/supabase.server";
import type { TurnstileEnv } from "~/lib/turnstile.server";
import DiffViewer from "~/components/DiffViewer";
import ReviewSummaryCard from "~/components/ReviewSummaryCard";
import VerifyGraphPage from "~/components/VerifyGraphPage";
import SecureRulesStudio from "~/components/SecureRulesStudio";
import AutomationsPage from "~/components/AutomationsPage";
import McpConsolePage from "~/components/McpConsolePage";
import SettingsPage from "~/components/SettingsPage";
import TurnstileWidget from "~/components/TurnstileWidget";

const DEFAULT_WORKFLOW_YAML = `name: InvariantGate PR Reviewer
on:
  pull_request:
    types: [opened, synchronize, reopened]
  issue_comment:
    types: [created]
permissions:
  contents: read
  pull-requests: write
  issues: write
jobs:
  review-pr:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: actions/setup-node@v4
        with: { node-version: "24" }
      - run: npm ci && npm run build:core && npm run build:cli
      - env:
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
          GITHUB_REPOSITORY: \${{ github.repository }}
          PR_NUMBER: \${{ github.event.pull_request.number }}
          AI_BASE_URL: \${{ vars.AI_BASE_URL || 'https://api.openai.com/v1' }}
          AI_MODEL: \${{ vars.AI_MODEL || 'gpt-4o-mini' }}
          AI_API_KEY: \${{ secrets.AI_API_KEY }}
        run: node packages/cli/dist/index.js check --repo . --github-repo "$GITHUB_REPOSITORY" --pr "$PR_NUMBER" --post-review`;

export const meta: MetaFunction = () => [
  { title: "InvariantGate — Cognitive PR & System-Invariant Reviewer" },
  {
    name: "description",
    content:
      "OpenAI-compatible PR reviewer with deterministic AST checks, .reviewer.yml rules, Cloudflare D1 System Truth Graph, and MCP server.",
  },
];

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env as Env & SupabaseEnv & TurnstileEnv;
  const store = await getD1Store(env.DB);
  const [{ user }, initialSnapshot, initialEvaluations, initialReviewerConfig] = await Promise.all([
    getAuthUser(request, env),
    store.getSnapshot(),
    store.getRecentEvaluations(50),
    store.getReviewerConfig(),
  ]);

  return {
    user,
    hasOAuthGitHubToken: Boolean(getGitHubTokenFromCookie(request)),
    supabaseConfigured: isSupabaseConfigured(env),
    turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? "",
    turnstileEnabled: Boolean(env.TURNSTILE_SECRET && env.TURNSTILE_SITE_KEY),
    initialSnapshot,
    initialEvaluations,
    initialReviewerConfig,
    reviewerConfigExists: true,
    workflowExists: true,
    workflowYaml: DEFAULT_WORKFLOW_YAML,
    dbPath: isSupabaseConfigured(env)
      ? "Supabase Postgres + Cloudflare D1"
      : "Cloudflare D1 (invariantgate-db)",
  };
}

type NavSection =
  | "review"
  | "verify"
  | "invariants"
  | "epistemic"
  | "automations"
  | "mcp"
  | "settings";

export default function HomeRoute() {
  const {
    user,
    hasOAuthGitHubToken,
    turnstileSiteKey,
    turnstileEnabled,
    initialSnapshot,
    initialEvaluations,
    initialReviewerConfig,
    reviewerConfigExists,
    workflowExists,
    workflowYaml,
    dbPath,
  } = useLoaderData<typeof loader>();

  const [turnstileToken, setTurnstileToken] = useState<string>("");
  const [turnstileResetSignal, setTurnstileResetSignal] = useState<number>(0);

  const [section, setSection] = useState<NavSection>("review");
  const [reviewSubTab, setReviewSubTab] = useState<"overview" | "check-pr">("overview");
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [cmdOpen, setCmdOpen] = useState<boolean>(false);
  const [cmdQuery, setCmdQuery] = useState<string>("");

  const [snapshot, setSnapshot] = useState<TruthGraphSnapshot>(initialSnapshot);
  const [reviewerConfig, setReviewerConfig] = useState<ReviewerConfig>(initialReviewerConfig);
  const [evaluations, setEvaluations] = useState<EvaluationResult[]>(initialEvaluations);
  const [selectedEvalId, setSelectedEvalId] = useState<string | null>(
    initialEvaluations[0]?.id ?? null
  );
  const [codeDraft, setCodeDraft] = useState<string>(initialEvaluations[0]?.diffCode ?? "");

  // Real GitHub PR Check form
  const [ghRepo, setGhRepo] = useState<string>("");
  const [ghPrNumber, setGhPrNumber] = useState<string>("");
  const [ghToken, setGhToken] = useState<string>("");
  const [postComment, setPostComment] = useState<boolean>(false);
  const [manualRepoMode, setManualRepoMode] = useState<boolean>(false);
  const [userRepos, setUserRepos] = useState<
    Array<{ id: number; fullName: string; isPrivate: boolean }>
  >([]);
  const [loadingRepos, setLoadingRepos] = useState<boolean>(false);
  const [repoPulls, setRepoPulls] = useState<
    Array<{ number: number; title: string; state: string; draft: boolean; author: string }>
  >([]);
  const [loadingPulls, setLoadingPulls] = useState<boolean>(false);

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

  // Auto-load Pull Requests whenever a repository is selected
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

  // OpenAI-compatible AI Provider Settings (persisted in localStorage)
  const [aiBaseUrl, setAiBaseUrl] = useState<string>(
    initialReviewerConfig.ai?.baseUrl ?? "https://api.openai.com/v1"
  );
  const [aiModel, setAiModel] = useState<string>(
    initialReviewerConfig.ai?.model ?? "gpt-4o-mini"
  );
  const [aiApiKey, setAiApiKey] = useState<string>("");
  const [aiHydrated, setAiHydrated] = useState<boolean>(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("invariantgate.aiSettings");
      if (saved) {
        const parsed = JSON.parse(saved) as {
          baseUrl?: string;
          model?: string;
          apiKey?: string;
        };
        if (parsed.baseUrl) setAiBaseUrl(parsed.baseUrl);
        if (parsed.model) setAiModel(parsed.model);
        if (typeof parsed.apiKey === "string") setAiApiKey(parsed.apiKey);
      }
    } catch {
      // ignore storage errors
    } finally {
      setAiHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!aiHydrated) return;
    try {
      window.localStorage.setItem(
        "invariantgate.aiSettings",
        JSON.stringify({ baseUrl: aiBaseUrl, model: aiModel, apiKey: aiApiKey })
      );
    } catch {
      // ignore storage errors
    }
  }, [aiHydrated, aiBaseUrl, aiModel, aiApiKey]);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [aiIssues, setAiIssues] = useState<
    Array<{
      path: string;
      line: number;
      severity: string;
      ruleId?: string;
      title: string;
      comment: string;
      suggestion?: string;
    }>
  >([]);

  const [loading, setLoading] = useState<boolean>(false);
  const [scanning, setScanning] = useState<boolean>(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [railSubTab, setRailSubTab] = useState<"trace" | "fix" | "comment">("trace");
  const [notice, setNotice] = useState<{ kind: "info" | "error"; text: string } | null>(null);

  const selectedEval =
    evaluations.find((e) => e.id === selectedEvalId) ?? evaluations[0] ?? null;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      } else if (e.key === "Escape") {
        setCmdOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleSelectEval = (ev: EvaluationResult) => {
    setSelectedEvalId(ev.id);
    setCodeDraft(ev.diffCode ?? "");
    setRailSubTab("trace");
    setReviewSubTab("overview");
    setSection("review");
  };

  const handleRepoInputChange = (raw: string) => {
    const prUrlMatch = raw
      .trim()
      .match(
        /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s#?]+?)(?:\.git)?(?:\/pull\/(\d+))?(?:[/?#].*)?$/i
      );
    if (prUrlMatch) {
      setGhRepo(`${prUrlMatch[1]}/${prUrlMatch[2]}`);
      if (prUrlMatch[3]) setGhPrNumber(prUrlMatch[3]);
      return;
    }
    setGhRepo(raw);
  };

  const handleCheckGitHubPr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ghRepo.trim() || !ghPrNumber.trim()) {
      setNotice({ kind: "error", text: "Enter a GitHub repository (owner/repo) and PR number." });
      return;
    }
    setLoading(true);
    setNotice(null);
    try {
      const useAi = Boolean(aiApiKey.trim() || /localhost|127\.0\.0\.1/i.test(aiBaseUrl));
      const res = await fetch("/api/github/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repo: ghRepo.trim(),
          prNumber: Number(ghPrNumber),
          token: ghToken.trim() || undefined,
          postComment,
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
      setAiSummary(data.aiSummary ?? null);
      setAiIssues(data.aiIssues ?? []);
      if (data.evaluations?.[0]) {
        setSelectedEvalId(data.evaluations[0].id);
        setCodeDraft(data.evaluations[0].diffCode ?? "");
      }
      setReviewSubTab("overview");
      setSection("review");
      setNotice({
        kind: data.aiError || data.postError ? "error" : "info",
        text: data.aiError
          ? `Checked ${ghRepo}#${ghPrNumber}, but AI review failed: ${data.aiError}`
          : data.postError
          ? `Review completed (${aiModel}), but posting to GitHub failed: ${data.postError}`
          : !data.aiRan
          ? `Checked ${ghRepo}#${ghPrNumber}: ${data.evaluations.length} file(s) · AI review skipped (configure API key in Settings)`
          : `Checked ${ghRepo}#${ghPrNumber}: ${data.evaluations.length} file(s) · AI (${aiModel}) found ${
              data.aiIssues?.length ?? 0
            } issue(s)${
              data.reviewUrl ? ` · Posted inline PR review (${data.inlineCount} comments)` : ""
            }`,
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

  const handleScanLocalRepo = async () => {
    setScanning(true);
    setNotice(null);
    try {
      const res = await fetch("/api/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as any;
      if (!res.ok) {
        setNotice({ kind: "error", text: data.error ?? "Repo scan failed" });
        return;
      }
      setSnapshot(data.snapshot);
      setNotice({
        kind: "info",
        text: `Scanned ${data.summary.scannedFiles} files → ${data.summary.entitiesUpserted} entities, ${data.summary.factsUpserted} facts, ${data.summary.codeownersFound} CODEOWNERS rules.`,
      });
    } finally {
      setScanning(false);
    }
  };

  const handleResolveQuestion = async (questionId: string, optionId: string, ownerHandle: string) => {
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

  const handleClearDb = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/reset", { method: "POST" });
      const data = (await res.json()) as any;
      setSnapshot(data.snapshot);
      setEvaluations([]);
      setAiSummary(null);
      setAiIssues([]);
      setSelectedEvalId(null);
      setCodeDraft("");
      setNotice({ kind: "info", text: "Cleared SQLite store (core invariants retained)." });
    } finally {
      setLoading(false);
    }
  };

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        invariantgate: {
          command: "node",
          args: ["packages/mcp-server/dist/index.js"],
        },
      },
    },
    null,
    2
  );

  const openQuestions = snapshot.openQuestions;
  const blockedEvaluations = evaluations.filter((e) => e.verdict === "BLOCK");
  const triageCount = openQuestions.length + blockedEvaluations.length;

  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: "review", label: "Review", icon: GitPullRequest, badge: evaluations.length || undefined },
    { id: "epistemic", label: "Triage", icon: HelpCircle, badge: triageCount || undefined },
    { id: "verify", label: "Verify", icon: Activity },
    { id: "invariants", label: "Secure", icon: Shield },
    { id: "automations", label: "Automations", icon: Zap },
    { id: "mcp", label: "MCP Agent", icon: Bot },
  ];

  const cmdActions = [
    {
      label: "Check a GitHub PR",
      action: () => {
        setSection("review");
        setReviewSubTab("check-pr");
      },
    },
    { label: "Open Triage Inbox (Blocked & C6)", action: () => setSection("epistemic") },
    { label: "Add or inspect System Truth facts (Verify)", action: () => setSection("verify") },
    { label: "Edit Invariants & .reviewer.yml (Secure)", action: () => setSection("invariants") },
    { label: "Scan local repository (K8s, CODEOWNERS, ADRs)", action: () => void handleScanLocalRepo() },
    { label: "Configure & test AI Provider (Settings)", action: () => setSection("settings") },
    { label: "Open PR Automations", action: () => setSection("automations") },
    { label: "Open MCP Agent Console", action: () => setSection("mcp") },
  ].filter((a) => a.label.toLowerCase().includes(cmdQuery.toLowerCase()));

  return (
    <div className="h-screen overflow-hidden bg-[#0B0B0D] text-[#F4F4F5] flex">
      {/* LEFT SIDEBAR */}
      <aside
        className={`${
          sidebarCollapsed ? "w-[60px]" : "w-[232px]"
        } shrink-0 h-full overflow-y-auto flex flex-col justify-between bg-[#0B0B0D] px-2.5 py-3 transition-all duration-150 select-none`}
      >
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1.5 h-8">
            <div className="flex items-center gap-2 min-w-0">
              <div className="h-6 w-6 rounded-md bg-[#1B1B20] border border-[#2B2B32] flex items-center justify-center shrink-0">
                <svg width="13" height="13" viewBox="0 0 18 18" fill="none">
                  <path d="M4 13V5M9 13V8M14 13V5" stroke="#F97316" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </div>
              {!sidebarCollapsed && (
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[13px] font-medium text-[#F4F4F5] truncate">
                    InvariantGate
                  </span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#1C1C21] text-[#9A9AA3] border border-[#28282F]">
                    Local
                  </span>
                </div>
              )}
            </div>
            <button
              onClick={() => setSidebarCollapsed((v) => !v)}
              className="text-[#7E7E87] hover:text-white p-1 rounded hover:bg-[#19191E] transition"
              title="Toggle sidebar"
            >
              <PanelLeft className="h-4 w-4" />
            </button>
          </div>

          {!sidebarCollapsed && (
            <button
              onClick={() => setCmdOpen(true)}
              className="w-full h-9 px-2.5 rounded-lg bg-[#141417] border border-[#222227] hover:border-[#32323A] flex items-center justify-between text-xs text-[#7E7E87] transition"
            >
              <span className="inline-flex items-center gap-2">
                <Search className="h-3.5 w-3.5" />
                Search
              </span>
              <span className="text-[10px] font-mono text-[#6E6E77]">Ctrl K</span>
            </button>
          )}

          <nav className="space-y-0.5 pt-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setSection(item.id)}
                  title={item.label}
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] transition ${
                    active
                      ? "bg-[#1C1C21] text-white font-medium"
                      : "text-[#A1A1AA] hover:text-white hover:bg-[#151519]"
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className={`h-4 w-4 shrink-0 ${active ? "text-white" : "text-[#7E7E87]"}`} />
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </span>
                  {!sidebarCollapsed && item.badge !== undefined && (
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                        item.id === "epistemic"
                          ? "bg-[#F5A524]/15 text-[#F5A524]"
                          : "bg-[#25252B] text-[#A1A1AA]"
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="border-t border-[#1E1E22] pt-3 space-y-0.5">
            <button
              onClick={handleScanLocalRepo}
              disabled={scanning}
              title="Scan local repository"
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] text-[#A1A1AA] hover:text-white hover:bg-[#151519] transition disabled:opacity-50"
            >
              <FolderSearch className="h-4 w-4 shrink-0 text-[#7E7E87]" />
              {!sidebarCollapsed && <span>{scanning ? "Scanning..." : "Scan Repo"}</span>}
            </button>
          </div>
        </div>

        <div className="border-t border-[#1E1E22] pt-3 space-y-0.5">
          <button
            onClick={() => setSection("settings")}
            title="AI Provider & Settings"
            className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] transition ${
              section === "settings"
                ? "bg-[#1C1C21] text-white font-medium"
                : "text-[#A1A1AA] hover:text-white hover:bg-[#151519]"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Settings className="h-4 w-4 shrink-0 text-[#7E7E87]" />
              {!sidebarCollapsed && <span>Settings</span>}
            </span>
            {!sidebarCollapsed && aiApiKey && (
              <span className="h-1.5 w-1.5 rounded-full bg-[#30A46C]" title="AI API Key configured" />
            )}
          </button>

          {!sidebarCollapsed && (
            <div className="pt-2 border-t border-[#1E1E22] mt-2">
              {user ? (
                <div className="flex items-center justify-between gap-2 px-1.5 py-1">
                  <div className="flex items-center gap-2 min-w-0">
                    {user.avatarUrl ? (
                      <img
                        src={user.avatarUrl}
                        alt={user.login}
                        className="h-6 w-6 rounded-full border border-[#2C2C34] shrink-0"
                      />
                    ) : (
                      <div className="h-6 w-6 rounded-full bg-[#222228] flex items-center justify-center text-[10px] font-mono text-white shrink-0">
                        {user.login.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-white truncate">{user.name}</div>
                      <div className="text-[10px] font-mono text-[#7E7E87] truncate">
                        @{user.login}
                      </div>
                    </div>
                  </div>
                  <Form method="post" action="/auth/logout">
                    <button
                      type="submit"
                      className="p-1 text-[#7E7E87] hover:text-white transition"
                      title="Sign out"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                    </button>
                  </Form>
                </div>
              ) : (
                <Link
                  to="/login"
                  className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg bg-[#16161B] border border-[#26262E] hover:border-[#3E3E4A] text-xs text-white transition"
                >
                  <span className="inline-flex items-center gap-2">
                    <Github className="h-3.5 w-3.5" />
                    Sign in with GitHub
                  </span>
                </Link>
              )}
            </div>
          )}

          {!sidebarCollapsed && (
            <div className="flex items-center justify-between px-2.5 pt-2 text-[11px] text-[#6E6E77]">
              <span className="font-mono truncate">Workers · D1</span>
              <button
                onClick={handleClearDb}
                className="text-[#6E6E77] hover:text-[#E5484D] transition"
                title="Clear stored evaluations"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* MAIN INSET PANEL */}
      <div className="flex-1 h-full p-2 pl-0 flex flex-col min-w-0 overflow-hidden">
        <div className="flex-1 min-h-0 bg-[#121214] border border-[#202024] rounded-xl flex flex-col overflow-hidden">
          {/* Top Sub-Tab Bar */}
          <header className="h-12 px-5 border-b border-[#1E1E23] flex items-center justify-between gap-4 shrink-0">
            <div className="flex items-center gap-5 h-full min-w-0 overflow-x-auto">
              {section === "review" && (
                <>
                  <button
                    onClick={() => setReviewSubTab("overview")}
                    className={`h-full inline-flex items-center gap-2 text-[13px] border-b-2 whitespace-nowrap shrink-0 transition ${
                      reviewSubTab === "overview"
                        ? "border-[#F97316] text-white font-medium"
                        : "border-transparent text-[#8E8E98] hover:text-white"
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    Overview
                  </button>
                  <button
                    onClick={() => setReviewSubTab("check-pr")}
                    className={`h-full inline-flex items-center gap-2 text-[13px] border-b-2 whitespace-nowrap shrink-0 transition ${
                      reviewSubTab === "check-pr"
                        ? "border-[#F97316] text-white font-medium"
                        : "border-transparent text-[#8E8E98] hover:text-white"
                    }`}
                  >
                    <GitPullRequest className="h-3.5 w-3.5" />
                    Check GitHub PR
                  </button>
                </>
              )}

              {section === "epistemic" && (
                <div className="h-full inline-flex items-center gap-2 text-[13px] border-b-2 border-[#F97316] text-white font-medium">
                  <HelpCircle className="h-3.5 w-3.5" />
                  Action Inbox & Triage
                </div>
              )}

              {section === "verify" && (
                <div className="h-full inline-flex items-center gap-2 text-[13px] border-b-2 border-[#F97316] text-white font-medium">
                  <Activity className="h-3.5 w-3.5" />
                  System Truth Graph
                </div>
              )}

              {section === "invariants" && (
                <div className="h-full inline-flex items-center gap-2 text-[13px] border-b-2 border-[#F97316] text-white font-medium">
                  <Shield className="h-3.5 w-3.5" />
                  Rules & .reviewer.yml Studio
                </div>
              )}

              {section === "automations" && (
                <div className="h-full inline-flex items-center gap-2 text-[13px] border-b-2 border-[#F97316] text-white font-medium">
                  <Zap className="h-3.5 w-3.5" />
                  PR Automations
                </div>
              )}

              {section === "mcp" && (
                <div className="h-full inline-flex items-center gap-2 text-[13px] border-b-2 border-[#F97316] text-white font-medium">
                  <Terminal className="h-3.5 w-3.5" />
                  MCP Agent Console
                </div>
              )}

              {section === "settings" && (
                <div className="h-full inline-flex items-center gap-2 text-[13px] border-b-2 border-[#F97316] text-white font-medium">
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  AI Provider Settings
                </div>
              )}
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                onClick={() => {
                  setSection("review");
                  setReviewSubTab("check-pr");
                }}
                className="h-7 px-3 rounded-md bg-white text-[#0B0B0D] hover:bg-neutral-200 text-xs font-medium whitespace-nowrap transition"
              >
                Check PR
              </button>
              <button
                onClick={() => setSection("automations")}
                className="p-1.5 rounded-md text-[#8E8E98] hover:text-white hover:bg-[#1C1C21] transition"
                title="PR Automations"
              >
                <MessageSquare className="h-4 w-4" />
              </button>
            </div>
          </header>

          {notice && (
            <div
              className={`px-5 py-2 border-b border-[#1E1E23] flex items-center justify-between text-xs ${
                notice.kind === "error"
                  ? "bg-[#E5484D]/10 text-[#FF8A8E]"
                  : "bg-[#17171B] text-[#D4D4D8]"
              }`}
            >
              <span className="font-mono text-[11px]">{notice.text}</span>
              <button onClick={() => setNotice(null)} className="text-[#8E8E98] hover:text-white">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* MAIN CONTENT BODY */}
          <div className="flex-1 overflow-y-auto">
            {/* 1. REVIEW -> CHECK PR FORM */}
            {section === "review" && (reviewSubTab === "check-pr" || evaluations.length === 0) && (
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
                      Fetches the PR diff, runs Tree-sitter AST checks against your System Truth
                      Graph and <span className="font-mono text-[#D4D4D8]">.reviewer.yml</span>, and
                      optionally posts inline review comments.
                    </p>
                  </div>

                  <form onSubmit={handleCheckGitHubPr} className="space-y-3">
                    {hasOAuthGitHubToken && !manualRepoMode ? (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="inline-flex items-center gap-1.5 text-[#4CC38A] font-mono">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#30A46C]" />
                            Connected as @{user?.login ?? "github"}
                          </span>
                          <button
                            type="button"
                            onClick={() => setManualRepoMode(true)}
                            className="text-[#8E8E98] hover:text-white transition"
                          >
                            Enter URL manually
                          </button>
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
                        {hasOAuthGitHubToken && (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => setManualRepoMode(false)}
                              className="text-[11px] text-[#8E8E98] hover:text-white transition"
                            >
                              ← Pick from my GitHub repos
                            </button>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <input
                            type="text"
                            placeholder="owner/repo or https://github.com/owner/repo"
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

                        {!hasOAuthGitHubToken && (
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

                    <div className="flex items-center justify-between pt-1">
                      <label className="inline-flex items-center gap-2 text-xs text-[#A1A1AA] select-none cursor-pointer">
                        <input
                          type="checkbox"
                          checked={postComment}
                          onChange={(e) => setPostComment(e.target.checked)}
                          className="rounded border-[#34343E] bg-[#0F0F12]"
                        />
                        Post inline PR review to GitHub
                      </label>

                      <button
                        type="button"
                        onClick={() => setSection("settings")}
                        className="text-xs text-[#8E8E98] hover:text-white transition"
                      >
                        {aiApiKey ? `AI: ${aiModel}` : "Configure AI Provider →"}
                      </button>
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
            )}

            {/* 1B. REVIEW -> OVERVIEW (KPI Strip + Interactive Diff Review) */}
            {section === "review" && reviewSubTab === "overview" && evaluations.length > 0 && (
              <div className="flex flex-col min-h-[calc(100vh-80px)]">
                {/* Summary KPI Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 border-b border-[#1E1E23] divide-x divide-[#1E1E23] bg-[#141418]">
                  <div className="px-5 py-3">
                    <div className="text-[10.5px] font-mono text-[#7E7E87]">FILES CHECKED</div>
                    <div className="text-lg font-semibold text-white tabular-nums">{evaluations.length}</div>
                  </div>
                  <div className="px-5 py-3">
                    <div className="text-[10.5px] font-mono text-[#7E7E87]">BLOCKED</div>
                    <div className="text-lg font-semibold text-[#FF8A8E] tabular-nums">
                      {blockedEvaluations.length}
                    </div>
                  </div>
                  <div className="px-5 py-3">
                    <div className="text-[10.5px] font-mono text-[#7E7E87]">PENDING C6 TRIAGE</div>
                    <div className="text-lg font-semibold text-[#F5A524] tabular-nums">
                      {openQuestions.length}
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
                              <span className={`h-1.5 w-1.5 rounded-full ${dotColor}`} />
                              #{ev.prNumber}
                            </span>
                            <span className="text-[10px] font-mono text-[#7E7E87]">{ev.language}</span>
                          </div>
                          <div className="text-xs font-mono text-[#D4D4D8] truncate">
                            {ev.filePath || ev.serviceId || "Historical evaluation"}
                          </div>
                          <div className="text-[11px] text-[#7E7E87] truncate mt-0.5">
                            {ev.prTitle || `PR #${ev.prNumber}`}
                          </div>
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

                        {/* CodeRabbit-style Review Comments, Pre-merge Checks, Fix-All Prompt & Walkthrough */}
                        <ReviewSummaryCard evaluation={selectedEval} fallbackModel={aiModel} />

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

                        <div className="px-4 border-b border-[#1E1E23] flex items-center gap-4 text-xs">
                          {[
                            { id: "trace", label: `Proof Trace (${selectedEval.proofChain.length})` },
                            { id: "fix", label: `Fix Plan (${selectedEval.fixPlan.length})` },
                            { id: "comment", label: "PR Comment" },
                          ].map((st) => (
                            <button
                              key={st.id}
                              onClick={() => setRailSubTab(st.id as "trace" | "fix" | "comment")}
                              className={`py-2.5 border-b-2 transition ${
                                railSubTab === st.id
                                  ? "border-[#F97316] text-white font-medium"
                                  : "border-transparent text-[#8E8E98] hover:text-white"
                              }`}
                            >
                              {st.label}
                            </button>
                          ))}
                        </div>

                        <div className="p-4 flex-1 overflow-y-auto">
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
                                  <div className="text-xs font-medium text-white mt-0.5">{step.title}</div>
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

            {/* 2. TRIAGE INBOX (Everything Requiring Human Action) */}
            {section === "epistemic" && (
              <div className="p-6 max-w-4xl space-y-6">
                {triageCount === 0 ? (
                  <div className="py-12 flex justify-center">
                    <div className="cr-dot-card w-full max-w-[520px] rounded-2xl border border-[#26262C] p-10 text-center space-y-4">
                      <div className="h-10 w-10 rounded-xl bg-[#222228] border border-[#303038] flex items-center justify-center mx-auto">
                        <HelpCircle className="h-4 w-4 text-[#D4D4D8]" />
                      </div>
                      <div className="space-y-1.5">
                        <h2 className="text-[15px] font-semibold text-white">Action inbox is clear</h2>
                        <p className="text-[13px] text-[#9A9AA3] leading-relaxed">
                          Blocked invariant violations and open C6 owner verification questions will
                          appear here for 1-click resolution.
                        </p>
                      </div>
                      <button
                        onClick={() => {
                          setSection("review");
                          setReviewSubTab("check-pr");
                        }}
                        className="h-9 px-4 rounded-lg bg-white hover:bg-neutral-200 text-[#0B0B0D] text-[13px] font-medium transition"
                      >
                        Check a PR
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {openQuestions.length > 0 && (
                      <div className="space-y-3">
                        <h3 className="text-xs font-mono uppercase tracking-wider text-[#F5A524]">
                          Pending Owner Verifications ({openQuestions.length})
                        </h3>
                        {openQuestions.map((q) => (
                          <div
                            key={q.id}
                            className="rounded-xl border border-[#282830] bg-[#16161A] p-5 space-y-3"
                          >
                            <div className="flex items-center justify-between text-xs font-mono">
                              <span className="text-[#F5A524]">
                                PR #{q.prNumber} · {q.invariantCode}
                              </span>
                              <span className="text-[#9A9AA3]">{q.ownerHandle}</span>
                            </div>
                            <div className="text-sm font-medium text-white">{q.question}</div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                              {q.options.map((opt) => (
                                <button
                                  key={opt.id}
                                  disabled={resolvingId !== null}
                                  onClick={() => handleResolveQuestion(q.id, opt.id, q.ownerHandle)}
                                  className="text-left p-3 rounded-lg border border-[#2B2B34] bg-[#111114] hover:border-white transition space-y-1"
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

                    {blockedEvaluations.length > 0 && (
                      <div className="space-y-3">
                        <h3 className="text-xs font-mono uppercase tracking-wider text-[#FF8A8E]">
                          Blocked PR Files ({blockedEvaluations.length})
                        </h3>
                        {blockedEvaluations.map((ev) => (
                          <div
                            key={ev.id}
                            className="rounded-xl border border-[#E5484D]/30 bg-[#16161A] p-4 flex items-center justify-between gap-4"
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-2 text-xs font-mono text-white">
                                <ShieldAlert className="h-3.5 w-3.5 text-[#E5484D] shrink-0" />
                                <span className="truncate">
                                  PR #{ev.prNumber}
                                  {ev.filePath || ev.prTitle ? ` · ${ev.filePath || ev.prTitle}` : ""}
                                </span>
                              </div>
                              <div className="text-xs text-[#9A9AA3] truncate">{ev.summary}</div>
                            </div>
                            <button
                              onClick={() => handleSelectEval(ev)}
                              className="h-8 px-3 rounded-lg bg-[#222229] hover:bg-[#2E2E37] text-xs text-white shrink-0"
                            >
                              Inspect Diff
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* 3. VERIFY (Interactive System Truth Graph + Add Fact) */}
            {section === "verify" && (
              <VerifyGraphPage
                snapshot={snapshot}
                scanning={scanning}
                onScanRepo={handleScanLocalRepo}
                onSnapshotUpdated={(next, msg) => {
                  setSnapshot(next);
                  setNotice({ kind: "info", text: msg });
                }}
              />
            )}

            {/* 4. SECURE (Interactive Rules & .reviewer.yml Studio) */}
            {section === "invariants" && (
              <SecureRulesStudio
                snapshot={snapshot}
                reviewerConfig={reviewerConfig}
                onUpdated={(nextSnap, nextCfg, msg) => {
                  setSnapshot(nextSnap);
                  if (nextCfg) setReviewerConfig(nextCfg);
                  if (msg) setNotice({ kind: "info", text: msg });
                }}
              />
            )}

            {/* 5. AUTOMATIONS (Interactive Workflow Cards) */}
            {section === "automations" && (
              <AutomationsPage
                workflowExists={workflowExists}
                reviewerConfigExists={reviewerConfigExists}
                scanning={scanning}
                onScanRepo={handleScanLocalRepo}
                onOpenCheckPr={() => {
                  setSection("review");
                  setReviewSubTab("check-pr");
                }}
                workflowYaml={workflowYaml}
              />
            )}

            {/* 6. MCP AGENT (Interactive Live Tool Console) */}
            {section === "mcp" && (
              <McpConsolePage snapshot={snapshot} dbPath={dbPath} mcpSnippet={mcpSnippet} />
            )}

            {/* 7. SETTINGS (Provider Presets + Live Connection Test) */}
            {section === "settings" && (
              <SettingsPage
                aiBaseUrl={aiBaseUrl}
                aiModel={aiModel}
                aiApiKey={aiApiKey}
                onChangeBaseUrl={setAiBaseUrl}
                onChangeModel={setAiModel}
                onChangeApiKey={setAiApiKey}
                onSave={() => {
                  setSection("review");
                  setReviewSubTab("check-pr");
                  setNotice({ kind: "info", text: `Saved AI provider settings (${aiModel})` });
                }}
                onScanRepo={handleScanLocalRepo}
                onClearDb={handleClearDb}
                scanning={scanning}
              />
            )}
          </div>
        </div>
      </div>

      {/* Ctrl+K Command Palette */}
      {cmdOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-start justify-center pt-24 px-4"
          onClick={() => setCmdOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-[#2A2A32] bg-[#141418] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-11 px-3.5 border-b border-[#222228] flex items-center gap-2.5">
              <Search className="h-4 w-4 text-[#7E7E87]" />
              <input
                autoFocus
                type="text"
                placeholder="Type a command..."
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                className="flex-1 bg-transparent text-xs text-white placeholder-[#6E6E77] focus:outline-none"
              />
              <span className="text-[10px] font-mono text-[#6E6E77]">ESC</span>
            </div>
            <div className="p-1.5 max-h-72 overflow-y-auto">
              {cmdActions.map((act, idx) => (
                <button
                  key={idx}
                  onClick={() => {
                    act.action();
                    setCmdOpen(false);
                    setCmdQuery("");
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg text-xs text-[#D4D4D8] hover:bg-[#1E1E24] hover:text-white transition"
                >
                  {act.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
