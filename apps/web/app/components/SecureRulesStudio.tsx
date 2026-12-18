import React, { useState } from "react";
import type { ReviewerConfig, TruthGraphSnapshot } from "@invariantgate/core";
import { Plus, Shield, Trash2, X } from "lucide-react";

interface SecureRulesStudioProps {
  snapshot: TruthGraphSnapshot;
  reviewerConfig: ReviewerConfig;
  onUpdated: (nextSnapshot: TruthGraphSnapshot, nextConfig?: ReviewerConfig, msg?: string) => void;
}

export default function SecureRulesStudio({
  snapshot,
  reviewerConfig,
  onUpdated,
}: SecureRulesStudioProps) {
  const [subTab, setSubTab] = useState<"invariants" | "custom" | "ignore">("invariants");
  const [saving, setSaving] = useState(false);

  // Add Invariant Form
  const [showAddInv, setShowAddInv] = useState(false);
  const [invCode, setInvCode] = useState("");
  const [invName, setInvName] = useState("");
  const [invSeverity, setInvSeverity] = useState<"CRITICAL" | "HIGH" | "MEDIUM">("HIGH");
  const [invDesc, setInvDesc] = useState("");

  // Custom rule & ignore pattern inputs
  const [newRule, setNewRule] = useState("");
  const [newIgnore, setNewIgnore] = useState("");

  const handleToggleInvariant = async (code: string, active: boolean) => {
    setSaving(true);
    try {
      const res = await fetch("/api/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "toggle_invariant", code, active }),
      });
      const data = (await res.json()) as any;
      if (data.snapshot) {
        onUpdated(data.snapshot, undefined, `${code} ${active ? "enabled" : "paused"}`);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAddInvariant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invCode.trim() || !invName.trim() || !invDesc.trim()) return;
    setSaving(true);
    try {
      const res = await fetch("/api/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "add_invariant",
          invariant: {
            code: invCode,
            name: invName,
            description: invDesc,
            severity: invSeverity,
            category: "CUSTOM",
          },
        }),
      });
      const data = (await res.json()) as any;
      if (data.snapshot) {
        onUpdated(
          data.snapshot,
          data.config,
          `Added system invariant ${invCode.toUpperCase()} to SQLite & .reviewer.yml`
        );
        setInvCode("");
        setInvName("");
        setInvDesc("");
        setShowAddInv(false);
      }
    } finally {
      setSaving(false);
    }
  };

  const saveConfig = async (nextConfig: ReviewerConfig, msg: string) => {
    setSaving(true);
    try {
      const res = await fetch("/api/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "save_reviewer_config", config: nextConfig }),
      });
      const data = (await res.json()) as any;
      if (data.snapshot) {
        onUpdated(data.snapshot, data.config, msg);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAddCustomRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRule.trim()) return;
    const next: ReviewerConfig = {
      ...reviewerConfig,
      customRules: [...reviewerConfig.customRules, newRule.trim()],
    };
    setNewRule("");
    await saveConfig(next, "Saved custom rule to .reviewer.yml");
  };

  const handleRemoveCustomRule = async (idx: number) => {
    const next: ReviewerConfig = {
      ...reviewerConfig,
      customRules: reviewerConfig.customRules.filter((_, i) => i !== idx),
    };
    await saveConfig(next, "Removed custom rule from .reviewer.yml");
  };

  const handleAddIgnore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newIgnore.trim()) return;
    const pat = newIgnore.trim();
    if (reviewerConfig.ignore.includes(pat)) return;
    const next: ReviewerConfig = {
      ...reviewerConfig,
      ignore: [...reviewerConfig.ignore, pat],
    };
    setNewIgnore("");
    await saveConfig(next, `Added ignore pattern "${pat}" to .reviewer.yml`);
  };

  const handleRemoveIgnore = async (pat: string) => {
    const next: ReviewerConfig = {
      ...reviewerConfig,
      ignore: reviewerConfig.ignore.filter((p) => p !== pat),
    };
    await saveConfig(next, `Removed ignore pattern "${pat}"`);
  };

  return (
    <div className="p-6 max-w-5xl space-y-5">
      {/* Header + Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 bg-[#18181D] p-1 rounded-lg border border-[#24242B]">
          {[
            { id: "invariants", label: `System Invariants (${snapshot.invariants.length})` },
            { id: "custom", label: `Custom Rules (${reviewerConfig.customRules.length})` },
            { id: "ignore", label: `Ignored Files (${reviewerConfig.ignore.length})` },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as "invariants" | "custom" | "ignore")}
              className={`px-3 py-1.5 rounded-md text-xs transition ${
                subTab === t.id
                  ? "bg-[#26262E] text-white font-medium"
                  : "text-[#8E8E98] hover:text-white"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {subTab === "invariants" && (
          <button
            onClick={() => setShowAddInv((v) => !v)}
            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-white hover:bg-neutral-200 text-[#0B0B0D] text-xs font-medium transition"
          >
            <Plus className="h-3.5 w-3.5" />
            New Invariant
          </button>
        )}
      </div>

      {/* TAB 1: SYSTEM INVARIANTS */}
      {subTab === "invariants" && (
        <div className="space-y-4">
          {showAddInv && (
            <form
              onSubmit={handleAddInvariant}
              className="rounded-xl border border-[#2C2C35] bg-[#16161B] p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white">Add System-Wide Invariant</span>
                <button
                  type="button"
                  onClick={() => setShowAddInv(false)}
                  className="text-[#8E8E98] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                <input
                  type="text"
                  placeholder="Code (e.g. INV-09)"
                  value={invCode}
                  onChange={(e) => setInvCode(e.target.value)}
                  className="h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] font-mono text-xs text-white focus:outline-none focus:border-[#52525E]"
                />
                <input
                  type="text"
                  placeholder="Rule Name (e.g. No Sync Locks)"
                  value={invName}
                  onChange={(e) => setInvName(e.target.value)}
                  className="sm:col-span-2 h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] text-xs text-white focus:outline-none focus:border-[#52525E]"
                />
                <select
                  value={invSeverity}
                  onChange={(e) => setInvSeverity(e.target.value as "CRITICAL" | "HIGH" | "MEDIUM")}
                  className="h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] font-mono text-xs text-white focus:outline-none"
                >
                  <option value="CRITICAL">CRITICAL</option>
                  <option value="HIGH">HIGH</option>
                  <option value="MEDIUM">MEDIUM</option>
                </select>
              </div>
              <textarea
                rows={2}
                placeholder="Describe the architectural rule (e.g. 'billing-svc runs 12 replicas — never use local locks')"
                value={invDesc}
                onChange={(e) => setInvDesc(e.target.value)}
                className="w-full p-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] text-xs text-white focus:outline-none focus:border-[#52525E]"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="h-8 px-4 rounded-lg bg-white hover:bg-neutral-200 text-[#0B0B0D] text-xs font-medium transition disabled:opacity-50"
                >
                  Save Invariant
                </button>
              </div>
            </form>
          )}

          <div className="space-y-2.5">
            {snapshot.invariants.map((rule) => (
              <div
                key={rule.id}
                className={`rounded-xl border p-4 flex items-start justify-between gap-4 transition ${
                  rule.active
                    ? "border-[#25252C] bg-[#16161A]"
                    : "border-[#1D1D22] bg-[#121215] opacity-60"
                }`}
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Shield className="h-3.5 w-3.5 text-[#F97316] shrink-0" />
                    <span className="font-mono text-xs font-semibold text-white">{rule.code}</span>
                    <span className="text-sm font-medium text-white">{rule.name}</span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#222228] text-[#A1A1AA]">
                      {rule.severity}
                    </span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#1E1E24] text-[#8E8E98]">
                      {rule.origin === "CORE" ? "CORE" : "CUSTOM / C5"}
                    </span>
                  </div>
                  <p className="text-xs text-[#9A9AA3] leading-relaxed">{rule.description}</p>
                </div>

                {/* Interactive Enable/Disable Switch */}
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleToggleInvariant(rule.code, !rule.active)}
                  aria-label={`Toggle ${rule.code}`}
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                    rule.active ? "bg-[#F97316]" : "bg-[#2C2C34]"
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white transition ${
                      rule.active ? "translate-x-4" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: CUSTOM RULES (.reviewer.yml) */}
      {subTab === "custom" && (
        <div className="space-y-4">
          <form onSubmit={handleAddCustomRule} className="flex gap-2">
            <input
              type="text"
              placeholder='Add a team rule (e.g. "Never leave console.log in production handlers")'
              value={newRule}
              onChange={(e) => setNewRule(e.target.value)}
              className="flex-1 h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] text-xs text-white focus:outline-none focus:border-[#52525E]"
            />
            <button
              type="submit"
              disabled={saving}
              className="h-9 px-4 rounded-lg bg-white hover:bg-neutral-200 text-[#0B0B0D] text-xs font-medium transition disabled:opacity-50"
            >
              Add Rule
            </button>
          </form>

          <div className="border border-[#232329] rounded-xl bg-[#16161A] divide-y divide-[#202026]">
            {reviewerConfig.customRules.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#8E8E98]">
                No custom rules yet. Add rules above—they write directly to{" "}
                <span className="font-mono text-white">.reviewer.yml</span>.
              </div>
            ) : (
              reviewerConfig.customRules.map((rule, idx) => (
                <div key={idx} className="px-4 py-3 flex items-center justify-between gap-4">
                  <span className="text-xs text-[#E4E4E7]">{rule}</span>
                  <button
                    onClick={() => handleRemoveCustomRule(idx)}
                    disabled={saving}
                    className="text-[#7E7E87] hover:text-[#E5484D] transition"
                    title="Remove rule"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: IGNORED FILES (.reviewer.yml) */}
      {subTab === "ignore" && (
        <div className="space-y-4">
          <form onSubmit={handleAddIgnore} className="flex gap-2">
            <input
              type="text"
              placeholder="Add glob pattern to ignore (e.g. generated/**, *.snap)"
              value={newIgnore}
              onChange={(e) => setNewIgnore(e.target.value)}
              className="flex-1 h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] font-mono text-xs text-white focus:outline-none focus:border-[#52525E]"
            />
            <button
              type="submit"
              disabled={saving}
              className="h-9 px-4 rounded-lg bg-white hover:bg-neutral-200 text-[#0B0B0D] text-xs font-medium transition disabled:opacity-50"
            >
              Add Pattern
            </button>
          </form>

          <div className="flex flex-wrap gap-2 p-4 rounded-xl border border-[#232329] bg-[#16161A]">
            {reviewerConfig.ignore.map((pat) => (
              <span
                key={pat}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#202027] border border-[#2E2E37] font-mono text-xs text-[#E4E4E7]"
              >
                {pat}
                <button
                  onClick={() => handleRemoveIgnore(pat)}
                  disabled={saving}
                  className="text-[#8E8E98] hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
