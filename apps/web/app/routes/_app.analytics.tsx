import React, { useState } from "react";
import { Link } from "react-router";
import type { MetaFunction } from "react-router";
import { BarChart3, Shield, ShieldAlert } from "lucide-react";
import { useAppLayout } from "./_app";

export const meta: MetaFunction = () => [{ title: "Analytics — InvariantGate" }];

export default function AnalyticsRoute() {
  const { evaluations, snapshot } = useAppLayout();
  const [subTab, setSubTab] = useState<"reviews" | "security">("reviews");

  const uniqueRepos = new Set(
    evaluations.map((e) => e.repoFullName).filter((r): r is string => Boolean(r))
  );
  const uniquePrKeys = new Set(
    evaluations.map((e) => `${e.repoFullName ?? "local"}#${e.prNumber}`)
  );

  const blockedCount = evaluations.filter((e) => e.verdict === "BLOCK").length;
  const approvedCount = evaluations.filter((e) => e.verdict === "APPROVE").length;
  const unknownCount = evaluations.filter((e) => e.verdict === "NEEDS_OWNER_VERIFICATION").length;
  const approvalRate =
    evaluations.length > 0 ? Math.round((approvedCount / evaluations.length) * 100) : 0;

  const totalViolations = evaluations.reduce((acc, e) => acc + e.violations.length, 0);
  const totalAiFindings = evaluations.reduce((acc, e) => acc + (e.aiIssues?.length ?? 0), 0);
  const criticalAiFindings = evaluations.reduce(
    (acc, e) =>
      acc +
      (e.aiIssues?.filter((i) => i.severity === "CRITICAL" || i.severity === "HIGH").length ?? 0),
    0
  );
  const learnedRulesCount = snapshot.invariants.filter((i) => i.origin !== "CORE").length;

  return (
    <div className="p-6 max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-white">Analytics</h2>
          <p className="text-xs text-[#9A9AA3]">
            Review activity, invariant catch rate, and security findings across your repositories.
          </p>
        </div>

        <div className="flex items-center gap-1 bg-[#18181D] p-1 rounded-lg border border-[#24242B]">
          <button
            onClick={() => setSubTab("reviews")}
            className={`px-3 py-1.5 rounded-md text-xs transition ${
              subTab === "reviews"
                ? "bg-[#26262E] text-white font-medium"
                : "text-[#8E8E98] hover:text-white"
            }`}
          >
            PR Reviews
          </button>
          <button
            onClick={() => setSubTab("security")}
            className={`px-3 py-1.5 rounded-md text-xs transition ${
              subTab === "security"
                ? "bg-[#26262E] text-white font-medium"
                : "text-[#8E8E98] hover:text-white"
            }`}
          >
            Security Overview
          </button>
        </div>
      </div>

      {subTab === "reviews" && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#24242B] bg-[#16161A] p-5 space-y-1">
            <div className="text-xs text-[#9A9AA3]">Active Repositories</div>
            <div className="text-2xl font-semibold text-white tabular-nums">{uniqueRepos.size}</div>
            <div className="text-[11px] font-mono text-[#7E7E87]">
              {uniqueRepos.size > 0
                ? Array.from(uniqueRepos).join(" · ")
                : "No repositories reviewed yet"}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-[#24242B] bg-[#16161A] p-5 space-y-3">
              <div className="text-xs font-medium text-[#D4D4D8]">Reviewed Pull Requests</div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="text-[11px] text-[#8E8E98]">Total PRs</div>
                  <div className="text-2xl font-semibold text-white tabular-nums mt-0.5">
                    {uniquePrKeys.size}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#8E8E98]">Files Analyzed</div>
                  <div className="text-2xl font-semibold text-white tabular-nums mt-0.5">
                    {evaluations.length}
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[#24242B] bg-[#16161A] p-5 space-y-3">
              <div className="text-xs font-medium text-[#D4D4D8]">Gate Verdicts</div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <div className="text-[11px] text-[#8E8E98]">Approved</div>
                  <div className="text-xl font-semibold text-[#4CC38A] tabular-nums mt-0.5">
                    {approvedCount}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#8E8E98]">Blocked</div>
                  <div className="text-xl font-semibold text-[#FF8A8E] tabular-nums mt-0.5">
                    {blockedCount}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#8E8E98]">C6 Paused</div>
                  <div className="text-xl font-semibold text-[#F5A524] tabular-nums mt-0.5">
                    {unknownCount}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#24242B] bg-[#16161A] p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs text-[#9A9AA3]">Pass Rate & Compiled Knowledge</div>
              <div className="text-sm text-white">
                <span className="font-mono font-semibold">{approvalRate}%</span> clean pass rate ·{" "}
                <span className="font-mono font-semibold">{snapshot.facts.length}</span> Truth Graph
                facts · <span className="font-mono font-semibold">{learnedRulesCount}</span> C5
                learned rules
              </div>
            </div>
            <Link
              to="/?tab=check"
              className="h-8 px-3.5 rounded-lg bg-white hover:bg-neutral-200 text-[#0B0B0D] text-xs font-medium inline-flex items-center transition"
            >
              Check a PR
            </Link>
          </div>
        </div>
      )}

      {subTab === "security" && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#24242B] bg-[#16161A] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium text-white">
                <Shield className="h-4 w-4 text-[#F97316]" />
                AI Diff Review Findings
              </div>
              <Link to="/" className="text-xs text-[#F97316] hover:underline">
                View →
              </Link>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              <div>
                <div className="text-[11px] text-[#8E8E98]">Total Findings</div>
                <div className="text-2xl font-semibold text-white tabular-nums">
                  {totalAiFindings}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#8E8E98]">Critical / High</div>
                <div className="text-2xl font-semibold text-[#FF8A8E] tabular-nums">
                  {criticalAiFindings}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#8E8E98]">Affected Repos</div>
                <div className="text-2xl font-semibold text-white tabular-nums">
                  {uniqueRepos.size}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#24242B] bg-[#16161A] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium text-white">
                <ShieldAlert className="h-4 w-4 text-[#E5484D]" />
                Deterministic System Invariant Violations
              </div>
              <Link to="/triage" className="text-xs text-[#F97316] hover:underline">
                Open Triage →
              </Link>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              <div>
                <div className="text-[11px] text-[#8E8E98]">Violations Caught</div>
                <div className="text-2xl font-semibold text-[#FF8A8E] tabular-nums">
                  {totalViolations}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#8E8E98]">Open C6 Escalations</div>
                <div className="text-2xl font-semibold text-[#F5A524] tabular-nums">
                  {snapshot.openQuestions.length}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#8E8E98]">Active Rules</div>
                <div className="text-2xl font-semibold text-white tabular-nums">
                  {snapshot.invariants.filter((i) => i.active).length}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#24242B] bg-[#16161A] p-5 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <BarChart3 className="h-4 w-4 text-[#8E8E98]" />
              <div className="text-xs text-[#9A9AA3]">
                All metrics are computed live from your tenant-isolated Cloudflare D1 store.
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
