import React, { useEffect, useState } from "react";
import {
  data,
  Form,
  Link,
  NavLink,
  Outlet,
  useLoaderData,
  useLocation,
  useNavigate,
  useOutletContext,
} from "react-router";
import type { LoaderFunctionArgs, MetaFunction, ShouldRevalidateFunction } from "react-router";
import type {
  EvaluationResult,
  ReviewerConfig,
  TruthGraphSnapshot,
} from "@invariantgate/core/edge";
import {
  Activity,
  BarChart3,
  Bot,
  FolderSearch,
  GitPullRequest,
  Github,
  HelpCircle,
  LogOut,
  MessageSquare,
  PanelLeft,
  Search,
  Settings,
  Shield,
  SlidersHorizontal,
  Terminal,
  X,
  Zap,
} from "lucide-react";
import { getD1Store } from "~/lib/d1-store.server";
import {
  getGitHubTokenFromCookie,
  isSupabaseConfigured,
  resolveTenantScope,
  type AuthUser,
  type SupabaseEnv,
} from "~/lib/supabase.server";
import type { TurnstileEnv } from "~/lib/turnstile.server";

export const DEFAULT_WORKFLOW_YAML = `name: InvariantGate PR Reviewer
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

/** Keep sidebar navigation 0ms instant — only revalidate layout loader on form submissions (e.g. logout). */
export const shouldRevalidate: ShouldRevalidateFunction = ({
  defaultShouldRevalidate,
  formMethod,
}) => (formMethod ? defaultShouldRevalidate : false);

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env as Env & SupabaseEnv & TurnstileEnv;
  const { scopeId, user, headers } = await resolveTenantScope(request, env);
  const store = await getD1Store(env.DB, scopeId);
  const {
    snapshot: initialSnapshot,
    evaluations: initialEvaluations,
    reviewerConfig: initialReviewerConfig,
  } = await store.getBootstrapPayload(50);

  return data(
    {
      user,
      hasOAuthGitHubToken: Boolean(await getGitHubTokenFromCookie(request, env)),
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
    },
    { headers }
  );
}

export interface AppLayoutContext {
  user: AuthUser | null;
  hasOAuthGitHubToken: boolean;
  turnstileSiteKey: string;
  turnstileEnabled: boolean;
  snapshot: TruthGraphSnapshot;
  setSnapshot: React.Dispatch<React.SetStateAction<TruthGraphSnapshot>>;
  evaluations: EvaluationResult[];
  setEvaluations: React.Dispatch<React.SetStateAction<EvaluationResult[]>>;
  selectedEvalId: string | null;
  setSelectedEvalId: React.Dispatch<React.SetStateAction<string | null>>;
  reviewerConfig: ReviewerConfig;
  setReviewerConfig: React.Dispatch<React.SetStateAction<ReviewerConfig>>;
  reviewerConfigExists: boolean;
  workflowExists: boolean;
  workflowYaml: string;
  dbPath: string;
  aiBaseUrl: string;
  setAiBaseUrl: React.Dispatch<React.SetStateAction<string>>;
  aiModel: string;
  setAiModel: React.Dispatch<React.SetStateAction<string>>;
  aiApiKey: string;
  setAiApiKey: React.Dispatch<React.SetStateAction<string>>;
  externalPrMode: boolean;
  setExternalPrMode: React.Dispatch<React.SetStateAction<boolean>>;
  externalPrDryRun: boolean;
  setExternalPrDryRun: React.Dispatch<React.SetStateAction<boolean>>;
  externalGitHubToken: string;
  setExternalGitHubToken: React.Dispatch<React.SetStateAction<string>>;
  scanning: boolean;
  handleScanLocalRepo: () => Promise<void>;
  handleClearDb: () => Promise<void>;
  setNotice: React.Dispatch<
    React.SetStateAction<{ kind: "info" | "error"; text: string } | null>
  >;
}

export function useAppLayout() {
  return useOutletContext<AppLayoutContext>();
}

const ROUTE_HEADERS: Record<
  string,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  "/": { label: "Review", icon: GitPullRequest },
  "/triage": { label: "Action Inbox & Triage", icon: HelpCircle },
  "/verify": { label: "System Truth Graph", icon: Activity },
  "/secure": { label: "Rules & .reviewer.yml Studio", icon: Shield },
  "/automations": { label: "PR Automations", icon: Zap },
  "/analytics": { label: "Analytics", icon: BarChart3 },
  "/mcp": { label: "MCP Agent Console", icon: Terminal },
  "/settings": { label: "AI Provider Settings", icon: SlidersHorizontal },
};

export default function AppLayout() {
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

  const location = useLocation();
  const navigate = useNavigate();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setSidebarCollapsed(true);
    }
  }, []);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [notice, setNotice] = useState<{ kind: "info" | "error"; text: string } | null>(null);
  const [scanning, setScanning] = useState(false);

  const [snapshot, setSnapshot] = useState<TruthGraphSnapshot>(initialSnapshot);
  const [evaluations, setEvaluations] = useState<EvaluationResult[]>(initialEvaluations);
  const [selectedEvalId, setSelectedEvalId] = useState<string | null>(
    initialEvaluations[0]?.id ?? null
  );
  const [reviewerConfig, setReviewerConfig] = useState<ReviewerConfig>(initialReviewerConfig);

  // OpenAI-compatible AI Provider Settings (URL/model in localStorage; API key in sessionStorage only)
  const [aiBaseUrl, setAiBaseUrl] = useState<string>(
    initialReviewerConfig.ai?.baseUrl ?? "https://api.openai.com/v1"
  );
  const [aiModel, setAiModel] = useState<string>(
    initialReviewerConfig.ai?.model ?? "gpt-4o-mini"
  );
  const [aiApiKey, setAiApiKey] = useState<string>("");
  const [aiHydrated, setAiHydrated] = useState<boolean>(false);

  // External PR checking settings (repos outside user's GitHub profile)
  const [externalPrMode, setExternalPrMode] = useState<boolean>(false);
  const [externalPrDryRun, setExternalPrDryRun] = useState<boolean>(true);
  const [externalGitHubToken, setExternalGitHubToken] = useState<string>("");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("invariantgate_ai_provider");
      if (saved) {
        const parsed = JSON.parse(saved) as {
          baseUrl?: string;
          model?: string;
          apiKey?: string;
        };
        if (parsed.baseUrl) setAiBaseUrl(parsed.baseUrl);
        if (parsed.model) setAiModel(parsed.model);
        // Migrate & scrub any legacy API key from localStorage into sessionStorage
        if (typeof parsed.apiKey === "string" && parsed.apiKey) {
          setAiApiKey(parsed.apiKey);
          window.sessionStorage.setItem("invariantgate_ai_key", parsed.apiKey);
          window.localStorage.setItem(
            "invariantgate_ai_provider",
            JSON.stringify({
              baseUrl: parsed.baseUrl ?? aiBaseUrl,
              model: parsed.model ?? aiModel,
            })
          );
        }
      }
      const sessionKey = window.sessionStorage.getItem("invariantgate_ai_key");
      if (sessionKey) setAiApiKey(sessionKey);

      const savedExt = window.localStorage.getItem("invariantgate_external_pr");
      if (savedExt) {
        const parsedExt = JSON.parse(savedExt) as {
          externalPrMode?: boolean;
          externalPrDryRun?: boolean;
        };
        if (typeof parsedExt.externalPrMode === "boolean") {
          setExternalPrMode(parsedExt.externalPrMode);
        }
        if (typeof parsedExt.externalPrDryRun === "boolean") {
          setExternalPrDryRun(parsedExt.externalPrDryRun);
        }
      }
      const sessionExtToken = window.sessionStorage.getItem("invariantgate_external_gh_token");
      if (sessionExtToken) setExternalGitHubToken(sessionExtToken);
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
        "invariantgate_ai_provider",
        JSON.stringify({ baseUrl: aiBaseUrl, model: aiModel })
      );
      if (aiApiKey) {
        window.sessionStorage.setItem("invariantgate_ai_key", aiApiKey);
      } else {
        window.sessionStorage.removeItem("invariantgate_ai_key");
      }
      window.localStorage.setItem(
        "invariantgate_external_pr",
        JSON.stringify({ externalPrMode, externalPrDryRun })
      );
      if (externalGitHubToken) {
        window.sessionStorage.setItem("invariantgate_external_gh_token", externalGitHubToken);
      } else {
        window.sessionStorage.removeItem("invariantgate_external_gh_token");
      }
    } catch {
      // ignore
    }
  }, [
    aiHydrated,
    aiBaseUrl,
    aiModel,
    aiApiKey,
    externalPrMode,
    externalPrDryRun,
    externalGitHubToken,
  ]);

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
        text:
          data.note ??
          `Synced ${data.summary.entitiesUpserted} entities, ${data.summary.factsUpserted} facts.`,
      });
    } finally {
      setScanning(false);
    }
  };

  const handleClearDb = async () => {
    const res = await fetch("/api/reset", { method: "POST" });
    const data = (await res.json()) as any;
    if (data.snapshot) setSnapshot(data.snapshot);
    setEvaluations([]);
    setSelectedEvalId(null);
    setNotice({ kind: "info", text: "Cleared your stored evaluations and facts." });
  };

  const openQuestionsCount = snapshot.openQuestions.length;
  const blockedCount = evaluations.filter((e) => e.verdict === "BLOCK").length;
  const triageCount = openQuestionsCount + blockedCount;

  const navItems: Array<{
    to: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
    amber?: boolean;
    end?: boolean;
  }> = [
    { to: "/", label: "Review", icon: GitPullRequest, badge: evaluations.length || undefined, end: true },
    { to: "/triage", label: "Triage", icon: HelpCircle, badge: triageCount || undefined, amber: true },
    { to: "/verify", label: "Verify", icon: Activity },
    { to: "/secure", label: "Secure", icon: Shield },
    { to: "/automations", label: "Automations", icon: Zap },
    { to: "/mcp", label: "MCP Agent", icon: Bot },
  ];

  const cmdActions = [
    { label: "Check a GitHub PR", action: () => navigate("/?tab=check") },
    { label: "Open Review Overview", action: () => navigate("/") },
    { label: "Open Triage Inbox (Blocked & C6)", action: () => navigate("/triage") },
    { label: "Open System Truth Graph (Verify)", action: () => navigate("/verify") },
    { label: "Edit Invariants & .reviewer.yml (Secure)", action: () => navigate("/secure") },
    { label: "Open PR Automations", action: () => navigate("/automations") },
    { label: "Open Analytics", action: () => navigate("/analytics") },
    { label: "Open MCP Agent Console", action: () => navigate("/mcp") },
    { label: "Configure & test AI Provider (Settings)", action: () => navigate("/settings") },
    { label: "Scan repository truth", action: () => void handleScanLocalRepo() },
  ].filter((a) => a.label.toLowerCase().includes(cmdQuery.toLowerCase()));

  const isReviewPage = location.pathname === "/";
  const currentHeader = ROUTE_HEADERS[location.pathname] ?? ROUTE_HEADERS["/"];
  const HeaderIcon = currentHeader.icon;

  const outletCtx: AppLayoutContext = {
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
    reviewerConfig,
    setReviewerConfig,
    reviewerConfigExists,
    workflowExists,
    workflowYaml,
    dbPath,
    aiBaseUrl,
    setAiBaseUrl,
    aiModel,
    setAiModel,
    aiApiKey,
    setAiApiKey,
    externalPrMode,
    setExternalPrMode,
    externalPrDryRun,
    setExternalPrDryRun,
    externalGitHubToken,
    setExternalGitHubToken,
    scanning,
    handleScanLocalRepo,
    handleClearDb,
    setNotice,
  };

  return (
    <div className="min-h-screen bg-[#0B0B0D] text-[#F4F4F5] flex">
      {/* PERSISTENT LEFT SIDEBAR */}
      <aside
        className={`${
          sidebarCollapsed ? "w-[60px]" : "w-[232px]"
        } shrink-0 flex flex-col justify-between bg-[#0B0B0D] px-2.5 py-3 transition-all duration-150 select-none`}
      >
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1.5 h-8">
            <Link to="/" className="flex items-center gap-2 min-w-0">
              <img
                src="/logo.jpg?v=2"
                alt="InvariantGate"
                className="h-6 w-6 rounded-md object-cover border border-[#2B2B32] shrink-0 bg-[#0B0B0D]"
              />
              {!sidebarCollapsed && (
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[13px] font-medium text-[#F4F4F5] truncate">
                    InvariantGate
                  </span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#1C1C21] text-[#9A9AA3] border border-[#28282F]">
                    v0.1
                  </span>
                </div>
              )}
            </Link>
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
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  prefetch="intent"
                  title={item.label}
                  className={({ isActive }) =>
                    `w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] transition ${
                      isActive
                        ? "bg-[#1C1C21] text-white font-medium"
                        : "text-[#A1A1AA] hover:text-white hover:bg-[#151519]"
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`h-4 w-4 shrink-0 ${isActive ? "text-white" : "text-[#7E7E87]"}`}
                        />
                        {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                      </span>
                      {!sidebarCollapsed && item.badge !== undefined && (
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                            item.amber
                              ? "bg-[#F5A524]/15 text-[#F5A524]"
                              : "bg-[#25252B] text-[#A1A1AA]"
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </>
                  )}
                </NavLink>
              );
            })}
          </nav>

          <div className="border-t border-[#1E1E22] pt-3 space-y-0.5">
            <NavLink
              to="/analytics"
              prefetch="intent"
              title="Analytics"
              className={({ isActive }) =>
                `w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] transition ${
                  isActive
                    ? "bg-[#1C1C21] text-white font-medium"
                    : "text-[#A1A1AA] hover:text-white hover:bg-[#151519]"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <BarChart3
                    className={`h-4 w-4 shrink-0 ${isActive ? "text-white" : "text-[#7E7E87]"}`}
                  />
                  {!sidebarCollapsed && <span>Analytics</span>}
                </>
              )}
            </NavLink>
            <button
              onClick={handleScanLocalRepo}
              disabled={scanning}
              title="Scan repository"
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] text-[#A1A1AA] hover:text-white hover:bg-[#151519] transition disabled:opacity-50"
            >
              <FolderSearch className="h-4 w-4 shrink-0 text-[#7E7E87]" />
              {!sidebarCollapsed && <span>{scanning ? "Scanning..." : "Scan Repo"}</span>}
            </button>
          </div>
        </div>

        <div className="border-t border-[#1E1E22] pt-3 space-y-0.5">
          <NavLink
            to="/settings"
            prefetch="intent"
            title="AI Provider & Settings"
            className={({ isActive }) =>
              `w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] transition ${
                isActive
                  ? "bg-[#1C1C21] text-white font-medium"
                  : "text-[#A1A1AA] hover:text-white hover:bg-[#151519]"
              }`
            }
          >
            {({ isActive }) => (
              <>
                <span className="flex items-center gap-2.5">
                  <Settings
                    className={`h-4 w-4 shrink-0 ${isActive ? "text-white" : "text-[#7E7E87]"}`}
                  />
                  {!sidebarCollapsed && <span>Settings</span>}
                </span>
                {!sidebarCollapsed && aiApiKey && (
                  <span className="h-1.5 w-1.5 rounded-full bg-[#30A46C]" title="AI configured" />
                )}
              </>
            )}
          </NavLink>

          <div className="pt-2 border-t border-[#1E1E22] mt-2">
            {user ? (
              sidebarCollapsed ? (
                <div className="flex flex-col items-center gap-2 py-1">
                  {user.avatarUrl ? (
                    <img
                      src={user.avatarUrl}
                      alt={user.login}
                      title={`@${user.login}`}
                      className="h-6 w-6 rounded-full border border-[#2C2C34]"
                    />
                  ) : (
                    <div
                      title={`@${user.login}`}
                      className="h-6 w-6 rounded-full bg-[#222228] flex items-center justify-center text-[10px] font-mono text-white"
                    >
                      {user.login.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <Form method="post" action="/auth/logout">
                    <button
                      type="submit"
                      className="p-1.5 text-[#7E7E87] hover:text-white transition"
                      title="Sign out"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                    </button>
                  </Form>
                </div>
              ) : (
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
              )
            ) : (
              <Link
                to="/login"
                title="Sign in with GitHub"
                className={`w-full flex items-center ${
                  sidebarCollapsed ? "justify-center px-1.5" : "justify-between px-2.5"
                } py-2 rounded-lg bg-[#16161B] border border-[#26262E] hover:border-[#3E3E4A] text-xs text-white transition`}
              >
                <span className="inline-flex items-center gap-2">
                  <Github className="h-3.5 w-3.5 shrink-0" />
                  {!sidebarCollapsed && <span>Sign in with GitHub</span>}
                </span>
              </Link>
            )}
          </div>
        </div>
      </aside>

      {/* MAIN INSET PANEL */}
      <div className="flex-1 p-2 pl-0 flex flex-col min-w-0">
        <div className="flex-1 bg-[#121214] border border-[#202024] rounded-xl flex flex-col overflow-hidden">
          {/* Shared Top Bar (for non-Review routes; Review renders its own Overview / Check PR tabs) */}
          {!isReviewPage && (
            <header className="h-12 px-5 border-b border-[#1E1E23] flex items-center justify-between gap-4 shrink-0">
              <div className="h-full inline-flex items-center gap-2 text-[13px] border-b-2 border-[#F97316] text-white font-medium">
                <HeaderIcon className="h-3.5 w-3.5" />
                {currentHeader.label}
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <Link
                  to="/?tab=check"
                  className="h-7 px-3 rounded-md bg-white text-[#0B0B0D] hover:bg-neutral-200 text-xs font-medium whitespace-nowrap inline-flex items-center transition"
                >
                  Check PR
                </Link>
                <Link
                  to="/automations"
                  className="p-1.5 rounded-md text-[#8E8E98] hover:text-white hover:bg-[#1C1C21] transition"
                  title="PR Automations"
                >
                  <MessageSquare className="h-4 w-4" />
                </Link>
              </div>
            </header>
          )}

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

          <div className="flex-1 overflow-y-auto flex flex-col">
            <Outlet context={outletCtx} />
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
                placeholder="Type a command or page..."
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
