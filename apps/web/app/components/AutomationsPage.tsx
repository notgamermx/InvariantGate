import React, { useState } from "react";
import type { EvaluationResult } from "@invariantgate/core/edge";
import {
  Check,
  Code2,
  Copy,
  FolderSearch,
  GitPullRequest,
  MessageSquare,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";

interface AutomationsPageProps {
  workflowExists: boolean;
  reviewerConfigExists: boolean;
  scanning: boolean;
  evaluations: EvaluationResult[];
  onScanRepo: () => void;
  onOpenCheckPr: () => void;
  onInspectEvaluation: (id: string) => void;
  workflowYaml: string;
}

export default function AutomationsPage({
  workflowExists,
  reviewerConfigExists,
  scanning,
  evaluations,
  onScanRepo,
  onOpenCheckPr,
  onInspectEvaluation,
  workflowYaml,
}: AutomationsPageProps) {
  const [subTab, setSubTab] = useState<"templates" | "activity">("templates");
  const [activitySearch, setActivitySearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "BLOCK" | "APPROVE" | "NEEDS_OWNER_VERIFICATION">("ALL");
  const [showYamlModal, setShowYamlModal] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard.writeText(workflowYaml);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const filteredActivity = evaluations.filter((ev) => {
    if (statusFilter !== "ALL" && ev.verdict !== statusFilter) return false;
    if (!activitySearch.trim()) return true;
    const q = activitySearch.toLowerCase();
    return (
      ev.prTitle.toLowerCase().includes(q) ||
      ev.filePath.toLowerCase().includes(q) ||
      (ev.repoFullName ?? "").toLowerCase().includes(q) ||
      String(ev.prNumber).includes(q)
    );
  });

  const cards = [
    {
      icon: GitPullRequest,
      title: "Pull Request Gatekeeper",
      status: workflowExists ? "Configured" : "Not detected",
      active: workflowExists,
      description:
        "Triggers automatically on PR opened, synchronized, and reopened. Runs invariant checks + chunked AI diff review and posts inline line comments.",
      actionLabel: "Run Manual PR Check",
      onAction: onOpenCheckPr,
    },
    {
      icon: MessageSquare,
      title: "@invariantgate Comment Replies",
      status: workflowExists ? "Ready" : "Pending workflow",
      active: workflowExists,
      description:
        "Listens to PR issue comments mentioning @invariantgate (e.g. '@invariantgate explain this') and replies with diff-grounded explanations.",
      actionLabel: "Inspect Workflow",
      onAction: () => setShowYamlModal(true),
    },
    {
      icon: FolderSearch,
      title: "Repository Truth Sync",
      status: reviewerConfigExists ? ".reviewer.yml active" : "Default config",
      active: true,
      description:
        "Scans local K8s/Compose YAML replicas, .github/CODEOWNERS, and ADRs/READMEs to keep the System Truth Graph up to date.",
      actionLabel: scanning ? "Scanning..." : "Scan Repo Now",
      onAction: onScanRepo,
    },
    {
      icon: ShieldCheck,
      title: "Branch Protection Enforcement",
      status: "Exit code 1 on BLOCK",
      active: true,
      description:
        "Exits with non-zero status on deterministic invariant violations or unresolved C6 epistemic escalations so GitHub blocks unsafe merges.",
      actionLabel: "View CI Setup",
      onAction: () => setShowYamlModal(true),
    },
  ];

  return (
    <div className="p-6 max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 bg-[#18181D] p-1 rounded-lg border border-[#24242B]">
          <button
            onClick={() => setSubTab("templates")}
            className={`px-3 py-1.5 rounded-md text-xs transition ${
              subTab === "templates"
                ? "bg-[#26262E] text-white font-medium"
                : "text-[#8E8E98] hover:text-white"
            }`}
          >
            Templates
          </button>
          <button
            onClick={() => setSubTab("activity")}
            className={`px-3 py-1.5 rounded-md text-xs transition ${
              subTab === "activity"
                ? "bg-[#26262E] text-white font-medium"
                : "text-[#8E8E98] hover:text-white"
            }`}
          >
            Activity ({evaluations.length})
          </button>
        </div>

        <button
          onClick={() => setShowYamlModal(true)}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#2A2A32] bg-[#17171C] hover:border-[#42424E] text-xs text-[#E4E4E7] transition"
        >
          <Code2 className="h-3.5 w-3.5 text-[#F97316]" />
          View Workflow YAML
        </button>
      </div>

      {subTab === "templates" ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {cards.map((card, i) => {
            const Icon = card.icon;
            return (
              <div
                key={i}
                className="rounded-xl border border-[#24242B] bg-[#16161A] p-5 flex flex-col justify-between gap-5"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="h-8 w-8 rounded-lg bg-[#202027] border border-[#2D2D36] flex items-center justify-center">
                      <Icon className="h-4 w-4 text-[#E4E4E7]" />
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 text-[11px] font-mono px-2 py-0.5 rounded-full ${
                        card.active
                          ? "bg-[#30A46C]/15 text-[#4CC38A]"
                          : "bg-[#26262E] text-[#8E8E98]"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          card.active ? "bg-[#30A46C]" : "bg-[#6E6E77]"
                        }`}
                      />
                      {card.status}
                    </span>
                  </div>
                  <div className="text-sm font-medium text-white">{card.title}</div>
                  <p className="text-xs text-[#9A9AA3] leading-relaxed">{card.description}</p>
                </div>

                <div>
                  <button
                    onClick={card.onAction}
                    disabled={scanning && card.title === "Repository Truth Sync"}
                    className="h-8 px-3.5 rounded-lg bg-[#222229] hover:bg-[#2C2C35] text-xs font-medium text-white transition disabled:opacity-50"
                  >
                    {card.actionLabel}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex-1 min-w-[220px] relative">
              <Search className="h-3.5 w-3.5 text-[#7E7E87] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search PR titles, numbers, or repos..."
                value={activitySearch}
                onChange={(e) => setActivitySearch(e.target.value)}
                className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] text-xs text-white placeholder-[#5E5E68] focus:outline-none focus:border-[#52525E]"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] text-xs text-white focus:outline-none"
            >
              <option value="ALL">All statuses</option>
              <option value="APPROVE">Approved</option>
              <option value="BLOCK">Blocked</option>
              <option value="NEEDS_OWNER_VERIFICATION">C6 Paused</option>
            </select>
          </div>

          <div className="border border-[#232329] rounded-xl overflow-hidden bg-[#16161A]">
            {filteredActivity.length === 0 ? (
              <div className="p-10 text-center text-xs text-[#8E8E98]">
                No activity yet. PR review runs will appear here.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#232329] bg-[#19191E] text-[11px] font-mono text-[#8E8E98]">
                    <th className="py-2.5 px-4 font-normal">PULL REQUEST</th>
                    <th className="py-2.5 px-4 font-normal">FILE</th>
                    <th className="py-2.5 px-4 font-normal">STATUS</th>
                    <th className="py-2.5 px-4 font-normal">RAN AT</th>
                    <th className="py-2.5 px-4 font-normal text-right">ACTION</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1F1F25]">
                  {filteredActivity.map((ev) => (
                    <tr key={ev.id} className="hover:bg-[#1A1A20] transition">
                      <td className="py-3 px-4">
                        <div className="font-mono text-white">
                          {ev.repoFullName ?? "local"} #{ev.prNumber}
                        </div>
                        <div className="text-[11px] text-[#8E8E98] truncate max-w-[240px]">
                          {ev.prTitle}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-[#D4D4D8] truncate max-w-[200px]">
                        {ev.filePath}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px]">
                        <span
                          className={
                            ev.verdict === "BLOCK"
                              ? "text-[#FF8A8E]"
                              : ev.verdict === "NEEDS_OWNER_VERIFICATION"
                              ? "text-[#F5A524]"
                              : "text-[#4CC38A]"
                          }
                        >
                          {ev.verdict}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-[#8E8E98] whitespace-nowrap">
                        {new Date(ev.evaluatedAt).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          onClick={() => onInspectEvaluation(ev.id)}
                          className="h-7 px-2.5 rounded-md bg-[#222229] hover:bg-[#2E2E37] text-[11px] text-white"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {showYamlModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => setShowYamlModal(false)}
        >
          <div
            className="w-full max-w-2xl rounded-xl border border-[#2A2A32] bg-[#141418] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-11 px-4 border-b border-[#222228] flex items-center justify-between text-xs">
              <span className="font-mono text-white">.github/workflows/invariantgate.yml</span>
              <div className="flex items-center gap-3">
                <button
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1.5 text-[#A1A1AA] hover:text-white"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-[#30A46C]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copied ? "Copied" : "Copy"}
                </button>
                <button
                  onClick={() => setShowYamlModal(false)}
                  className="text-[#8E8E98] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <pre className="p-4 font-mono text-[11.5px] text-[#D4D4D8] overflow-auto max-h-[70vh] leading-relaxed">
              {workflowYaml}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
