import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  FolderSearch,
  GitPullRequest,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
  Zap,
} from "lucide-react";

interface SettingsPageProps {
  userLogin?: string;
  aiBaseUrl: string;
  aiModel: string;
  aiApiKey: string;
  onChangeBaseUrl: (v: string) => void;
  onChangeModel: (v: string) => void;
  onChangeApiKey: (v: string) => void;
  externalPrMode: boolean;
  onChangeExternalPrMode: (v: boolean) => void;
  externalPrDryRun: boolean;
  onChangeExternalPrDryRun: (v: boolean) => void;
  externalGitHubToken: string;
  onChangeExternalGitHubToken: (v: string) => void;
  onOpenExternalPr: () => void;
  onSave: () => void;
  onScanRepo: () => void;
  onClearDb: () => void;
  scanning: boolean;
}

interface DiscoveredModel {
  id: string;
  ownedBy?: string;
}

const PRESETS = [
  { label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  {
    label: "NVIDIA NIM",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    model: "nvidia/nemotron-3.5-lightning-30b-a3b",
  },
  { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini" },
  { label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile" },
  {
    label: "Together",
    baseUrl: "https://api.together.xyz/v1",
    model: "meta-llama/Llama-3.3-70B-Instruct-Turbo",
  },
  { label: "Ollama (Local)", baseUrl: "http://localhost:11434/v1", model: "qwen2.5-coder:7b" },
  { label: "LM Studio", baseUrl: "http://localhost:1234/v1", model: "local-model" },
];

function detectProviderFromKey(apiKey: string): { label: string; baseUrl: string } | null {
  const trimmed = apiKey.trim();
  if (trimmed.startsWith("nvapi-")) {
    return { label: "NVIDIA NIM", baseUrl: "https://integrate.api.nvidia.com/v1" };
  }
  if (trimmed.startsWith("sk-or-")) {
    return { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" };
  }
  if (trimmed.startsWith("gsk_")) {
    return { label: "Groq", baseUrl: "https://api.groq.com/openai/v1" };
  }
  return null;
}

export default function SettingsPage({
  userLogin,
  aiBaseUrl,
  aiModel,
  aiApiKey,
  onChangeBaseUrl,
  onChangeModel,
  onChangeApiKey,
  externalPrMode,
  onChangeExternalPrMode,
  externalPrDryRun,
  onChangeExternalPrDryRun,
  externalGitHubToken,
  onChangeExternalGitHubToken,
  onOpenExternalPr,
  onSave,
  onScanRepo,
  onClearDb,
  scanning,
}: SettingsPageProps) {
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [detectedProvider, setDetectedProvider] = useState<string | null>(null);
  const [models, setModels] = useState<DiscoveredModel[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [modelQuery, setModelQuery] = useState("");
  const lastAutoFetchRef = useRef<string>("");

  const fetchModels = useCallback(
    async (baseUrl: string, apiKey: string, silent = false) => {
      const cleanedUrl = baseUrl.trim();
      if (!cleanedUrl.startsWith("https://")) {
        if (!silent) {
          setModelsError("Live model discovery requires an HTTPS BASE_URL.");
        }
        return;
      }

      setLoadingModels(true);
      setModelsError(null);
      try {
        const res = await fetch("/api/ai/models", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ baseUrl: cleanedUrl, apiKey: apiKey.trim() }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          models?: DiscoveredModel[];
          error?: string;
        };
        if (!res.ok || !data.ok) {
          setModels([]);
          setModelsError(data.error ?? "Could not fetch models from provider.");
          return;
        }
        const list = Array.isArray(data.models) ? data.models : [];
        setModels(list);
        if (list.length === 0) {
          setModelsError("Provider returned an empty model list.");
        }
      } catch {
        setModels([]);
        setModelsError("Network error while listing models.");
      } finally {
        setLoadingModels(false);
      }
    },
    []
  );

  // Auto-detect provider from key prefix when user types or pastes a key
  const handleApiKeyChange = (value: string) => {
    onChangeApiKey(value);
    const detected = detectProviderFromKey(value);
    if (detected) {
      setDetectedProvider(detected.label);
      if (aiBaseUrl !== detected.baseUrl) {
        onChangeBaseUrl(detected.baseUrl);
        setTestResult(null);
      }
    } else {
      setDetectedProvider(null);
    }
  };

  // Auto-fetch available models (debounced 500ms) when a valid HTTPS BASE_URL + key (>=12 chars) is set
  useEffect(() => {
    const trimmedUrl = aiBaseUrl.trim();
    const trimmedKey = aiApiKey.trim();
    if (!trimmedUrl.startsWith("https://") || trimmedKey.length < 12) return;

    const sig = `${trimmedUrl}::${trimmedKey}`;
    if (lastAutoFetchRef.current === sig) return;

    const timer = window.setTimeout(() => {
      lastAutoFetchRef.current = sig;
      void fetchModels(trimmedUrl, trimmedKey, true);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [aiBaseUrl, aiApiKey, fetchModels]);

  const filteredModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        (m.ownedBy ? m.ownedBy.toLowerCase().includes(q) : false)
    );
  }, [models, modelQuery]);

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/ai/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseUrl: aiBaseUrl,
          apiKey: aiApiKey,
          model: aiModel,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        model?: string;
        latencyMs?: number;
        error?: string;
      };
      if (data.ok) {
        setTestResult({
          ok: true,
          message: `Connected to ${data.model} in ${data.latencyMs}ms`,
        });
      } else {
        setTestResult({
          ok: false,
          message: data.error ?? "Connection failed",
        });
      }
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : "Network error",
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="p-6 max-w-3xl space-y-6">
      <div className="rounded-xl border border-[#24242B] bg-[#16161A] p-6 space-y-5">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-white">OpenAI-Compatible AI Provider</h2>
          <p className="text-xs text-[#9A9AA3]">
            Paste any OpenAI-compatible API key (e.g. NVIDIA NIM, OpenRouter, Groq, OpenAI) to
            auto-detect the provider and list all available models for your key.
          </p>
        </div>

        {/* One-Click Provider Presets */}
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => {
            const active = aiBaseUrl === p.baseUrl;
            return (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  onChangeBaseUrl(p.baseUrl);
                  onChangeModel(p.model);
                  setTestResult(null);
                  setModels([]);
                  setModelsError(null);
                  setDetectedProvider(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs border transition ${
                  active
                    ? "bg-[#24242E] border-[#F97316] text-white font-medium"
                    : "bg-[#111115] border-[#25252D] text-[#A1A1AA] hover:text-white"
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <div className="space-y-3 text-xs">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="font-mono text-[11px] text-[#A1A1AA]">API_KEY</label>
              {detectedProvider && (
                <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-[#F97316]">
                  <Sparkles className="h-3 w-3" />
                  Auto-detected: {detectedProvider}
                </span>
              )}
            </div>
            <input
              type="password"
              placeholder="sk-... / nvapi-... / sk-or-... / gsk_... (optional for local)"
              value={aiApiKey}
              onChange={(e) => handleApiKeyChange(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] focus:border-[#52525E] focus:outline-none font-mono text-xs text-white"
            />
          </div>

          <div className="space-y-1">
            <label className="font-mono text-[11px] text-[#A1A1AA]">BASE_URL</label>
            <input
              type="text"
              value={aiBaseUrl}
              onChange={(e) => {
                onChangeBaseUrl(e.target.value);
                setModels([]);
                setModelsError(null);
              }}
              className="w-full h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] focus:border-[#52525E] focus:outline-none font-mono text-xs text-white"
            />
          </div>

          <div className="space-y-1">
            <label className="font-mono text-[11px] text-[#A1A1AA]">MODEL</label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={aiModel}
                onChange={(e) => onChangeModel(e.target.value)}
                className="flex-1 h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] focus:border-[#52525E] focus:outline-none font-mono text-xs text-white"
              />
              <button
                type="button"
                disabled={loadingModels || !aiBaseUrl.trim().startsWith("https://")}
                onClick={() => void fetchModels(aiBaseUrl, aiApiKey, false)}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#2E2E38] bg-[#1C1C22] hover:bg-[#25252E] text-xs text-white whitespace-nowrap transition disabled:opacity-45"
                title="Fetch available models from GET {BASE_URL}/models"
              >
                {loadingModels ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#F97316]" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5 text-[#F97316]" />
                )}
                Fetch Models
              </button>
            </div>
          </div>

          {modelsError && (
            <div className="p-2.5 rounded-lg border border-[#E5484D]/35 bg-[#E5484D]/10 text-[11px] font-mono text-[#FF8A8E]">
              {modelsError}
            </div>
          )}

          {models.length > 0 && (
            <div className="rounded-lg border border-[#26262F] bg-[#0F0F12] overflow-hidden">
              <div className="h-9 px-3 border-b border-[#22222A] flex items-center gap-2">
                <Search className="h-3.5 w-3.5 text-[#7E7E87] shrink-0" />
                <input
                  type="text"
                  placeholder={`Search ${models.length} available models...`}
                  value={modelQuery}
                  onChange={(e) => setModelQuery(e.target.value)}
                  className="flex-1 bg-transparent text-xs text-white placeholder-[#6E6E77] focus:outline-none font-mono"
                />
                <span className="text-[10px] font-mono text-[#7E7E87] shrink-0">
                  {filteredModels.length}/{models.length}
                </span>
              </div>
              <div className="max-h-56 overflow-y-auto p-1.5 space-y-0.5">
                {filteredModels.length === 0 ? (
                  <div className="px-3 py-4 text-center text-[11px] text-[#7E7E87]">
                    No models match &ldquo;{modelQuery}&rdquo;.
                  </div>
                ) : (
                  filteredModels.map((m) => {
                    const selected = aiModel === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          onChangeModel(m.id);
                          setTestResult(null);
                        }}
                        className={`w-full text-left px-2.5 py-1.5 rounded-md border flex items-center justify-between gap-2 transition ${
                          selected
                            ? "bg-[#22222B] border-[#F97316] text-white"
                            : "border-transparent hover:bg-[#191920] text-[#C4C4CC] hover:text-white"
                        }`}
                      >
                        <span className="font-mono text-[11px] truncate">{m.id}</span>
                        {m.ownedBy && (
                          <span className="text-[10px] font-mono text-[#7E7E87] shrink-0">
                            {m.ownedBy}
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {testResult && (
          <div
            className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
              testResult.ok
                ? "border-[#30A46C]/40 bg-[#30A46C]/10 text-[#4CC38A]"
                : "border-[#E5484D]/40 bg-[#E5484D]/10 text-[#FF8A8E]"
            }`}
          >
            {testResult.ok ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0" />
            )}
            <span className="font-mono text-[11px]">{testResult.message}</span>
          </div>
        )}

        <div className="flex items-center justify-between pt-2">
          <button
            type="button"
            disabled={testing}
            onClick={handleTestConnection}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg border border-[#2E2E38] bg-[#1C1C22] hover:bg-[#25252E] text-xs font-medium text-white transition disabled:opacity-50"
          >
            <Zap className="h-3.5 w-3.5 text-[#F97316]" />
            {testing ? "Testing..." : "Test Connection"}
          </button>

          <button
            type="button"
            onClick={onSave}
            className="h-9 px-5 rounded-lg bg-white hover:bg-neutral-200 text-[#0B0B0D] text-xs font-medium transition"
          >
            Save Settings
          </button>
        </div>
      </div>

      {/* External PR Checking (Repos Outside Your Profile) */}
      <div className="rounded-xl border border-[#24242B] bg-[#16161A] p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-[#F97316]" />
              <h2 className="text-base font-semibold text-white">
                External PR Mode (Repos Outside Your Profile)
              </h2>
            </div>
            <p className="text-xs text-[#9A9AA3] leading-relaxed">
              Check pull requests on external, fork, or organization repositories not listed under{" "}
              <span className="font-mono text-[#D4D4D8]">
                {userLogin ? `@${userLogin}` : "your GitHub profile"}
              </span>{" "}
              to inspect for issues safely.
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenExternalPr}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#222229] hover:bg-[#2C2C35] text-xs font-medium text-white transition shrink-0"
          >
            <GitPullRequest className="h-3.5 w-3.5 text-[#F97316]" />
            Check External PR
          </button>
        </div>

        <div className="space-y-3">
          <label className="flex items-start justify-between gap-4 p-3.5 rounded-lg border border-[#24242C] bg-[#111115] cursor-pointer">
            <div className="space-y-0.5">
              <div className="text-xs font-medium text-white">
                Default Check PR tab to External PR URL input
              </div>
              <div className="text-[11px] text-[#8E8E98]">
                Opens the Check GitHub PR form directly on the manual URL / owner/repo input instead
                of your profile repository dropdown.
              </div>
            </div>
            <input
              type="checkbox"
              checked={externalPrMode}
              onChange={(e) => onChangeExternalPrMode(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[#34343E] bg-[#0F0F12] accent-[#F97316] shrink-0"
            />
          </label>

          <label className="flex items-start justify-between gap-4 p-3.5 rounded-lg border border-[#24242C] bg-[#111115] cursor-pointer">
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-white">
                <ShieldCheck className="h-3.5 w-3.5 text-[#4CC38A]" />
                Dry-run only for external PRs (Recommended)
              </div>
              <div className="text-[11px] text-[#8E8E98]">
                Automatically blocks posting comments to GitHub when the repository owner is not{" "}
                <span className="font-mono text-[#D4D4D8]">
                  {userLogin ? `@${userLogin}` : "your account"}
                </span>
                . Runs full issue detection locally so you can verify your PR safely.
              </div>
            </div>
            <input
              type="checkbox"
              checked={externalPrDryRun}
              onChange={(e) => onChangeExternalPrDryRun(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[#34343E] bg-[#0F0F12] accent-[#F97316] shrink-0"
            />
          </label>

          <div className="space-y-1 pt-1">
            <label className="font-mono text-[11px] text-[#A1A1AA]">
              EXTERNAL_GITHUB_TOKEN (Optional · Session only)
            </label>
            <input
              type="password"
              placeholder="ghp_... / github_pat_... (only needed for private external repos)"
              value={externalGitHubToken}
              onChange={(e) => onChangeExternalGitHubToken(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] focus:border-[#52525E] focus:outline-none font-mono text-xs text-white placeholder-[#5E5E68]"
            />
            <p className="text-[11px] text-[#7E7E87]">
              Public external PRs work without any token. Stored in sessionStorage only and cleared
              when you close the tab.
            </p>
          </div>
        </div>
      </div>

      {/* Workspace Maintenance */}
      <div className="rounded-xl border border-[#24242B] bg-[#16161A] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-0.5">
          <div className="text-sm font-medium text-white">Local SQLite Store & Repo Sync</div>
          <div className="text-xs text-[#8E8E98]">
            Re-index K8s YAML, CODEOWNERS, and ADRs or reset stored evaluations.
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onScanRepo}
            disabled={scanning}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#222229] hover:bg-[#2C2C35] text-xs text-white transition"
          >
            <FolderSearch className="h-3.5 w-3.5" />
            {scanning ? "Scanning..." : "Scan Repo"}
          </button>
          <button
            onClick={onClearDb}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#E5484D]/30 bg-[#E5484D]/10 hover:bg-[#E5484D]/20 text-xs text-[#FF8A8E] transition"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear DB
          </button>
        </div>
      </div>
    </div>
  );
}
