import React, { useEffect, useState } from "react";
import {
  Check,
  Code2,
  Copy,
  FolderSearch,
  GitPullRequest,
  MessageSquare,
  ShieldCheck,
  X,
} from "lucide-react";

interface AutomationsPageProps {
  workflowExists: boolean;
  reviewerConfigExists: boolean;
  scanning: boolean;
  onScanRepo: () => void;
  onOpenCheckPr: () => void;
  workflowYaml: string;
}

export default function AutomationsPage({
  workflowExists,
  reviewerConfigExists,
  scanning,
  onScanRepo,
  onOpenCheckPr,
  workflowYaml,
}: AutomationsPageProps) {
  const [showYamlModal, setShowYamlModal] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!showYamlModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowYamlModal(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showYamlModal]);

  const handleCopy = () => {
    void navigator.clipboard.writeText(workflowYaml);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const cards = [
    {
      icon: GitPullRequest,
      title: "Pull Request Gatekeeper",
      status: workflowExists ? "Configured" : "Not detected",
      active: workflowExists,
      description:
        "Triggers automatically on PR opened, synchronized, and reopened. Runs Tree-sitter AST checks + chunked AI diff review and posts inline line comments.",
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
        "Scans local K8s/Compose YAML replicas, .github/CODEOWNERS, and ADRs/READMEs to keep the SQLite System Truth Graph up to date.",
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
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-white">PR Automations</h2>
          <p className="text-xs text-[#9A9AA3]">
            Automated GitHub Actions workflows and repository truth synchronization.
          </p>
        </div>

        <button
          onClick={() => setShowYamlModal(true)}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#2A2A32] bg-[#17171C] hover:border-[#42424E] text-xs text-[#E4E4E7] transition"
        >
          <Code2 className="h-3.5 w-3.5 text-[#F97316]" />
          View Workflow YAML
        </button>
      </div>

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

      {/* Collapsible Workflow Drawer/Modal */}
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
                  {copied ? <Check className="h-3.5 w-3.5 text-[#30A46C]" /> : <Copy className="h-3.5 w-3.5" />}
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
