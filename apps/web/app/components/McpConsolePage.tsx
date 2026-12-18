import React, { useEffect, useState } from "react";
import type { TruthGraphSnapshot } from "@invariantgate/core";
import { Bot, Check, Code2, Copy, Database, Play, X } from "lucide-react";

interface McpConsolePageProps {
  snapshot: TruthGraphSnapshot;
  dbPath: string;
  mcpSnippet: string;
}

export default function McpConsolePage({ snapshot, dbPath, mcpSnippet }: McpConsolePageProps) {
  const [selectedEntityId, setSelectedEntityId] = useState<string>(
    snapshot.entities[0]?.id ?? ""
  );
  const [queryOutput, setQueryOutput] = useState<string | null>(null);
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!showConfigModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowConfigModal(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showConfigModal]);

  const runLiveTruthQuery = () => {
    const entity = snapshot.entities.find((e) => e.id === selectedEntityId) ?? null;
    const facts = snapshot.facts.filter((f) => f.entityId === selectedEntityId);
    const result = {
      tool: "query_system_truth",
      entity,
      activeFacts: facts.filter((f) => f.status === "ACTIVE"),
      unknownFacts: facts.filter((f) => f.status === "UNKNOWN"),
      supersededFacts: facts.filter((f) => f.status === "SUPERSEDED"),
    };
    setQueryOutput(JSON.stringify(result, null, 2));
  };

  const handleCopy = () => {
    void navigator.clipboard.writeText(mcpSnippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const tools = [
    { name: "check_pr_diff", desc: "Runs Tree-sitter AST + System Truth Graph + C6 gate on any diff" },
    { name: "query_system_truth", desc: "Returns active, unknown, and superseded facts for any entity" },
    { name: "scan_repository", desc: "Ingests K8s YAML, CODEOWNERS, and ADRs into SQLite" },
    { name: "get_pending_questions", desc: "Lists open C6 epistemic escalations awaiting CODEOWNERS" },
    { name: "resolve_epistemic_question", desc: "Records owner verification and compiles permanent C5 rules" },
  ];

  return (
    <div className="p-6 max-w-5xl space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-white">MCP Agent Context (C7)</h2>
          <p className="text-xs text-[#9A9AA3]">
            IDE coding agents and this dashboard share the exact same live SQLite System Truth Graph.
          </p>
        </div>
        <button
          onClick={() => setShowConfigModal(true)}
          className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-white hover:bg-neutral-200 text-[#0B0B0D] text-xs font-medium transition"
        >
          <Code2 className="h-3.5 w-3.5" />
          Connect IDE (mcp.json)
        </button>
      </div>

      {/* Live Shared Store Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border border-[#24242B] bg-[#16161A] p-4 space-y-1">
          <div className="text-[11px] font-mono text-[#8E8E98] flex items-center gap-1.5">
            <Database className="h-3.5 w-3.5 text-[#30A46C]" /> SHARED SQLITE STORE
          </div>
          <div className="text-xs font-mono text-white truncate" title={dbPath}>
            {dbPath}
          </div>
        </div>
        <div className="rounded-xl border border-[#24242B] bg-[#16161A] p-4 space-y-1">
          <div className="text-[11px] font-mono text-[#8E8E98]">EXPOSED RESOURCES</div>
          <div className="text-xs font-mono text-white">
            truth-graph ({snapshot.entities.length} nodes) · invariants ({snapshot.invariants.length})
          </div>
        </div>
        <div className="rounded-xl border border-[#24242B] bg-[#16161A] p-4 space-y-1">
          <div className="text-[11px] font-mono text-[#8E8E98]">ACTIVE MCP TOOLS</div>
          <div className="text-xs font-mono text-white">{tools.length} tools ready via stdio</div>
        </div>
      </div>

      {/* Interactive MCP Tool Tester */}
      <div className="rounded-xl border border-[#24242B] bg-[#16161A] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-[#F97316]" />
            <span className="text-sm font-medium text-white inline-flex items-center gap-1.5">
              Test
              <code className="font-mono text-xs px-1.5 py-0.5 rounded bg-[#0F0F12] border border-[#2A2A32] text-[#F97316]">
                query_system_truth
              </code>
              Live
            </span>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={selectedEntityId}
              onChange={(e) => setSelectedEntityId(e.target.value)}
              className="h-8 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] font-mono text-xs text-white focus:outline-none"
            >
              {snapshot.entities.length === 0 ? (
                <option value="">No entities in graph yet</option>
              ) : (
                snapshot.entities.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.id}
                  </option>
                ))
              )}
            </select>
            <button
              onClick={runLiveTruthQuery}
              disabled={!selectedEntityId}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#24242C] hover:bg-[#30303A] text-xs font-medium text-white transition disabled:opacity-40"
            >
              <Play className="h-3 w-3 fill-current" />
              Run Tool
            </button>
          </div>
        </div>

        {queryOutput && (
          <pre className="p-3.5 rounded-lg bg-[#0D0D10] border border-[#222228] font-mono text-[11px] text-[#D4D4D8] overflow-auto max-h-64">
            {queryOutput}
          </pre>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-2 border-t border-[#222228]">
          {tools.map((t) => (
            <div key={t.name} className="p-3 rounded-lg bg-[#121216] border border-[#202026] space-y-1">
              <div className="font-mono text-xs text-white">{t.name}</div>
              <div className="text-[11px] text-[#8E8E98]">{t.desc}</div>
            </div>
          ))}
        </div>
      </div>

      {showConfigModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => setShowConfigModal(false)}
        >
          <div
            className="w-full max-w-lg rounded-xl border border-[#2A2A32] bg-[#141418] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-11 px-4 border-b border-[#222228] flex items-center justify-between text-xs">
              <span className="font-mono text-white">mcp.json</span>
              <div className="flex items-center gap-3">
                <button
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1.5 text-[#A1A1AA] hover:text-white"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-[#30A46C]" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? "Copied" : "Copy"}
                </button>
                <button
                  onClick={() => setShowConfigModal(false)}
                  className="text-[#8E8E98] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <pre className="p-4 font-mono text-xs text-[#D4D4D8] overflow-auto">{mcpSnippet}</pre>
          </div>
        </div>
      )}
    </div>
  );
}
