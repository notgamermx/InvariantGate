import React, { useState } from "react";
import { useNavigate } from "react-router";
import type { MetaFunction } from "react-router";
import { Search } from "lucide-react";
import SecureRulesStudio from "~/components/SecureRulesStudio";
import { useAppLayout } from "./_app";

export const meta: MetaFunction = () => [{ title: "Secure — Rules & Learnings — InvariantGate" }];

export default function SecureRoute() {
  const {
    snapshot,
    setSnapshot,
    evaluations,
    reviewerConfig,
    setReviewerConfig,
    setNotice,
  } = useAppLayout();
  const navigate = useNavigate();

  const [mode, setMode] = useState<"rules" | "repos" | "learnings">("rules");
  const [learningQuery, setLearningQuery] = useState("");
  const [learningFilter, setLearningFilter] = useState<"ALL" | "C5" | "CORE" | "WEEK">("ALL");

  // Aggregate reviewed repositories
  const repoStats = new Map<
    string,
    { repo: string; files: number; findings: number; highCritical: number; lastChecked: string }
  >();
  for (const ev of evaluations) {
    const repo = ev.repoFullName ?? "local";
    const prev = repoStats.get(repo) ?? {
      repo,
      files: 0,
      findings: 0,
      highCritical: 0,
      lastChecked: ev.evaluatedAt,
    };
    const aiHigh =
      ev.aiIssues?.filter((i) => i.severity === "CRITICAL" || i.severity === "HIGH").length ?? 0;
    prev.files += 1;
    prev.findings += ev.violations.length + (ev.aiIssues?.length ?? 0);
    prev.highCritical += ev.violations.length + aiHigh;
    if (ev.evaluatedAt > prev.lastChecked) prev.lastChecked = ev.evaluatedAt;
    repoStats.set(repo, prev);
  }
  const repoRows = Array.from(repoStats.values());

  // Learnings (compiled invariants + C5 owner decisions)
  const oneWeekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const c5Rules = snapshot.invariants.filter((i) => i.origin !== "CORE");
  const coreRules = snapshot.invariants.filter((i) => i.origin === "CORE");
  const weekRules = snapshot.invariants.filter(
    (i) => new Date(i.createdAt).getTime() >= oneWeekAgo
  );

  const visibleLearnings = snapshot.invariants.filter((rule) => {
    if (learningFilter === "C5" && rule.origin === "CORE") return false;
    if (learningFilter === "CORE" && rule.origin !== "CORE") return false;
    if (learningFilter === "WEEK" && new Date(rule.createdAt).getTime() < oneWeekAgo) return false;
    if (!learningQuery.trim()) return true;
    const q = learningQuery.toLowerCase();
    return (
      rule.code.toLowerCase().includes(q) ||
      rule.name.toLowerCase().includes(q) ||
      rule.description.toLowerCase().includes(q)
    );
  });

  return (
    <div className="flex flex-col flex-1">
      {/* Top Sub-Navigation matching CodeRabbit Secure / Learnings */}
      <div className="px-6 pt-4 border-b border-[#1E1E23] flex items-center gap-5 text-xs">
        {[
          { id: "rules", label: "Rules & .reviewer.yml" },
          { id: "repos", label: `Repositories (${repoRows.length})` },
          { id: "learnings", label: `Learnings (${snapshot.invariants.length})` },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setMode(t.id as "rules" | "repos" | "learnings")}
            className={`pb-3 border-b-2 transition ${
              mode === t.id
                ? "border-[#F97316] text-white font-medium"
                : "border-transparent text-[#8E8E98] hover:text-white"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {mode === "rules" && (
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

      {mode === "repos" && (
        <div className="p-6 max-w-5xl space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">Repositories</h2>
              <p className="text-xs text-[#9A9AA3]">
                Findings and invariant coverage across repositories checked in your workspace.
              </p>
            </div>
            <button
              onClick={() => navigate("/?tab=check")}
              className="h-8 px-3.5 rounded-lg bg-white hover:bg-neutral-200 text-[#0B0B0D] text-xs font-medium transition"
            >
              Check Repository PR
            </button>
          </div>

          <div className="border border-[#232329] rounded-xl overflow-hidden bg-[#16161A]">
            {repoRows.length === 0 ? (
              <div className="p-10 text-center text-xs text-[#8E8E98]">
                No repositories checked yet. Run a PR check to populate coverage stats.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#232329] bg-[#19191E] text-[11px] font-mono text-[#8E8E98]">
                    <th className="py-2.5 px-4 font-normal">REPOSITORY</th>
                    <th className="py-2.5 px-4 font-normal">FILES CHECKED</th>
                    <th className="py-2.5 px-4 font-normal"># OF FINDINGS</th>
                    <th className="py-2.5 px-4 font-normal">HIGH / CRITICAL</th>
                    <th className="py-2.5 px-4 font-normal text-right">ACTION</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1F1F25]">
                  {repoRows.map((row) => (
                    <tr key={row.repo} className="hover:bg-[#1A1A20] transition">
                      <td className="py-3 px-4 font-mono text-white">{row.repo}</td>
                      <td className="py-3 px-4 font-mono text-[#D4D4D8]">{row.files}</td>
                      <td className="py-3 px-4 font-mono text-[#D4D4D8]">{row.findings}</td>
                      <td className="py-3 px-4 font-mono text-[#FF8A8E]">{row.highCritical}</td>
                      <td className="py-3 px-4 text-right">
                        <button
                          onClick={() => navigate("/?tab=check")}
                          className="h-7 px-2.5 rounded-md bg-[#222229] hover:bg-[#2E2E37] text-[11px] text-white"
                        >
                          Run Check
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

      {mode === "learnings" && (
        <div className="p-6 max-w-5xl space-y-5">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-white">Learnings</h2>
            <p className="text-xs text-[#9A9AA3]">
              Manage what InvariantGate has learned from your team&apos;s C5 owner decisions and
              enforced invariants.
            </p>
          </div>

          <div className="relative max-w-md">
            <Search className="h-3.5 w-3.5 text-[#7E7E87] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search learnings..."
              value={learningQuery}
              onChange={(e) => setLearningQuery(e.target.value)}
              className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] text-xs text-white placeholder-[#5E5E68] focus:outline-none focus:border-[#52525E]"
            />
          </div>

          {/* 4 Interactive KPI Filter Cards matching CodeRabbit Learnings */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { id: "ALL", label: "Total learnings", count: snapshot.invariants.length },
              { id: "C5", label: "C5 owner compiled", count: c5Rules.length },
              { id: "CORE", label: "Core invariants", count: coreRules.length },
              { id: "WEEK", label: "Created this week", count: weekRules.length },
            ].map((card) => {
              const active = learningFilter === card.id;
              return (
                <button
                  key={card.id}
                  onClick={() => setLearningFilter(card.id as any)}
                  className={`text-left rounded-xl border p-4 transition ${
                    active
                      ? "border-[#3B82F6] bg-[#161922]"
                      : "border-[#24242B] bg-[#16161A] hover:border-[#34343E]"
                  }`}
                >
                  <div className="text-xs text-[#A1A1AA]">{card.label}</div>
                  <div className="text-xl font-semibold text-white tabular-nums mt-1">
                    {card.count}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="border border-[#232329] rounded-xl overflow-hidden bg-[#16161A] divide-y divide-[#1F1F25]">
            {visibleLearnings.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#8E8E98]">
                No learnings match your filter.
              </div>
            ) : (
              visibleLearnings.map((rule) => (
                <div key={rule.id} className="p-4 flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-mono font-semibold text-white">{rule.code}</span>
                      <span className="font-medium text-[#E4E4E7]">{rule.name}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#222228] text-[#A1A1AA]">
                        {rule.origin}
                      </span>
                    </div>
                    <p className="text-xs text-[#9A9AA3] leading-relaxed">{rule.description}</p>
                  </div>
                  <span className="text-[11px] font-mono text-[#7E7E87] shrink-0">
                    {rule.severity}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
