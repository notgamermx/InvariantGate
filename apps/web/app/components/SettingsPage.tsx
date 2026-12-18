import React, { useState } from "react";
import { CheckCircle2, FolderSearch, Trash2, XCircle, Zap } from "lucide-react";

interface SettingsPageProps {
  aiBaseUrl: string;
  aiModel: string;
  aiApiKey: string;
  onChangeBaseUrl: (v: string) => void;
  onChangeModel: (v: string) => void;
  onChangeApiKey: (v: string) => void;
  onSave: () => void;
  onScanRepo: () => void;
  onClearDb: () => void;
  scanning: boolean;
}

const PRESETS = [
  { label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  { label: "NVIDIA NIM", baseUrl: "https://integrate.api.nvidia.com/v1", model: "nvidia/nemotron-3.5-lightning-30b-a3b" },
  { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini" },
  { label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile" },
  { label: "Together", baseUrl: "https://api.together.xyz/v1", model: "meta-llama/Llama-3.3-70B-Instruct-Turbo" },
  { label: "Ollama (Local)", baseUrl: "http://localhost:11434/v1", model: "qwen2.5-coder:7b" },
  { label: "LM Studio", baseUrl: "http://localhost:1234/v1", model: "local-model" },
];

export default function SettingsPage({
  aiBaseUrl,
  aiModel,
  aiApiKey,
  onChangeBaseUrl,
  onChangeModel,
  onChangeApiKey,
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
      const data = (await res.json()) as any;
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
            Pick a preset or enter any OpenAI-style endpoint. Leave API Key blank for local Ollama or LM Studio.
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
            <label className="font-mono text-[11px] text-[#A1A1AA]">BASE_URL</label>
            <input
              type="text"
              value={aiBaseUrl}
              onChange={(e) => onChangeBaseUrl(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] focus:border-[#52525E] focus:outline-none font-mono text-xs text-white"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-mono text-[11px] text-[#A1A1AA]">MODEL</label>
              <input
                type="text"
                value={aiModel}
                onChange={(e) => onChangeModel(e.target.value)}
                className="w-full h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] focus:border-[#52525E] focus:outline-none font-mono text-xs text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="font-mono text-[11px] text-[#A1A1AA]">API_KEY</label>
              <input
                type="password"
                placeholder="sk-... / nvapi-... (optional for local)"
                value={aiApiKey}
                onChange={(e) => onChangeApiKey(e.target.value)}
                className="w-full h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] focus:border-[#52525E] focus:outline-none font-mono text-xs text-white"
              />
            </div>
          </div>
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
