import React, { useState } from "react";
import { Link } from "react-router";
import type { EvaluationResult } from "@invariantgate/core";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Info,
  XCircle,
} from "lucide-react";

interface ReviewSummaryCardProps {
  evaluation: EvaluationResult;
  fallbackModel?: string;
}

export default function ReviewSummaryCard({
  evaluation,
  fallbackModel,
}: ReviewSummaryCardProps) {
  const aiIssues = evaluation.aiIssues ?? [];
  const majorIssues = aiIssues.filter((i) => i.severity === "CRITICAL" || i.severity === "HIGH");
  const minorIssues = aiIssues.filter((i) => i.severity === "MEDIUM" || i.severity === "LOW");
  const violations = evaluation.violations ?? [];
  const totalMajor = majorIssues.length + violations.length;
  const totalMinor = minorIssues.length;

  const [openMajor, setOpenMajor] = useState(totalMajor > 0);
  const [openMinor, setOpenMinor] = useState(false);
  const [openPreMerge, setOpenPreMerge] = useState(false);
  const [openFixPrompt, setOpenFixPrompt] = useState(false);
  const [openReviewInfo, setOpenReviewInfo] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedIssueIdx, setCopiedIssueIdx] = useState<string | null>(null);
  const aiSkipped = !evaluation.aiModel && !evaluation.reviewMeta?.model;

  const preMergeChecks = evaluation.preMergeChecks ?? [];
  const failedChecks = preMergeChecks.filter((c) => c.status === "FAIL").length;
  const warnChecks = preMergeChecks.filter((c) => c.status === "WARN").length;

  const fixAllPrompt =
    evaluation.fixAllPrompt ||
    (totalMajor + totalMinor === 0
      ? `PR #${evaluation.prNumber} ("${evaluation.prTitle}") has no blocking issues to fix. Review the walkthrough and verify tests pass before merging.`
      : [
          `Fix all review findings in PR #${evaluation.prNumber} ("${evaluation.prTitle}"):`,
          "",
          ...violations.map(
            (v, idx) =>
              `${idx + 1}. [${v.severity} · ${v.invariantCode}] ${v.filePath}:${v.line} — ${v.invariantName}\n   ${v.proofSummary}`
          ),
          ...aiIssues.map(
            (iss, idx) =>
              `${violations.length + idx + 1}. [${iss.severity}] ${iss.path}:${iss.line} — ${iss.title}\n   ${iss.comment}${
                iss.suggestion ? `\n   Suggested fix: ${iss.suggestion}` : ""
              }`
          ),
        ].join("\n\n"));

  const handleCopyPrompt = (text: string, key?: string) => {
    void navigator.clipboard.writeText(text);
    if (key) {
      setCopiedIssueIdx(key);
      setTimeout(() => setCopiedIssueIdx(null), 1800);
    } else {
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 1800);
    }
  };

  return (
    <div className="rounded-xl border border-[#26262E] bg-[#141419] overflow-hidden divide-y divide-[#202028]">
      {/* Header */}
      <div className="px-4 py-3 flex items-center justify-between gap-3 bg-[#17171D]">
        <div className="flex items-center gap-2 min-w-0">
          <div className="h-5 w-5 rounded-full bg-[#F97316]/15 border border-[#F97316]/40 flex items-center justify-center shrink-0">
            <Bot className="h-3 w-3 text-[#F97316]" />
          </div>
          <span className="text-sm font-semibold text-white truncate">Review comments</span>
        </div>
        <span className="text-[11px] font-mono text-[#8E8E98] shrink-0 whitespace-nowrap">
          {evaluation.aiModel || fallbackModel || "Tree-sitter AST"}
        </span>
      </div>

      {/* Missing AI API Key Warning */}
      {aiSkipped && (
        <div className="px-4 py-2.5 bg-[#F5A524]/10 text-[11.5px] text-[#F8C568] flex items-start justify-between gap-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-3.5 w-3.5 text-[#F5A524] shrink-0 mt-0.5" />
            <span>
              <strong>AI Review Skipped:</strong> No AI API key is configured. Only deterministic
              static/invariant checks ran on this PR.
            </span>
          </div>
          <Link
            to="/settings"
            className="underline text-white whitespace-nowrap shrink-0 hover:text-[#F97316]"
          >
            Add key →
          </Link>
        </div>
      )}

      {/* Inline Comments (Major / Minor) + Pre-merge checks */}
      <div className="p-4 space-y-2.5 text-xs">
        <div className="text-[11px] font-semibold text-[#A1A1AA]">Inline Comments</div>

        {/* Major Accordion */}
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setOpenMajor((v) => !v)}
            className="w-full flex items-center gap-2 text-left py-1 rounded hover:bg-white/[0.03] transition"
          >
            {openMajor ? (
              <ChevronDown className="h-3.5 w-3.5 text-[#7E7E87]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-[#7E7E87]" />
            )}
            <span className="font-medium text-[#F97316]">Major</span>
            <span className="text-[#7E7E87] font-mono">· {totalMajor}</span>
          </button>

          {openMajor && (
            <div className="pl-5 space-y-2">
              {totalMajor === 0 ? (
                <div className="text-[11.5px] text-[#7E7E87]">No major issues found.</div>
              ) : (
                <>
                  {violations.map((v, idx) => {
                    const key = `v-${idx}`;
                    const singlePrompt = `Fix [${v.severity} · ${v.invariantCode}] at ${v.filePath}:${v.line} (${v.invariantName}):\n${v.proofSummary}`;
                    return (
                      <div
                        key={key}
                        className="p-3 rounded-lg border border-[#E5484D]/30 bg-[#101014] space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                          <span className="text-white truncate">
                            {v.filePath}:{v.line}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyPrompt(singlePrompt, key)}
                            className="inline-flex items-center gap-1 text-[10.5px] text-[#A1A1AA] hover:text-white shrink-0"
                          >
                            {copiedIssueIdx === key ? (
                              <Check className="h-3 w-3 text-[#4CC38A]" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            {copiedIssueIdx === key ? "Copied" : "Copy fix prompt"}
                          </button>
                        </div>
                        <div className="font-medium text-[#FF8A8E]">
                          {v.invariantCode} · {v.invariantName}
                        </div>
                        <p className="text-[#B4B4BE] leading-relaxed">{v.proofSummary}</p>
                      </div>
                    );
                  })}

                  {majorIssues.map((iss, idx) => {
                    const key = `maj-${idx}`;
                    const singlePrompt = `Fix [${iss.severity}] at ${iss.path}:${iss.line} — ${iss.title}:\n${iss.comment}${
                      iss.suggestion ? `\nSuggested fix:\n${iss.suggestion}` : ""
                    }`;
                    return (
                      <div
                        key={key}
                        className="p-3 rounded-lg border border-[#F97316]/30 bg-[#101014] space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                          <span className="text-white truncate">
                            {iss.path}:{iss.line}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyPrompt(singlePrompt, key)}
                            className="inline-flex items-center gap-1 text-[10.5px] text-[#A1A1AA] hover:text-white shrink-0"
                          >
                            {copiedIssueIdx === key ? (
                              <Check className="h-3 w-3 text-[#4CC38A]" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            {copiedIssueIdx === key ? "Copied" : "Copy fix prompt"}
                          </button>
                        </div>
                        <div className="font-medium text-[#FDBA74]">{iss.title}</div>
                        <p className="text-[#B4B4BE] leading-relaxed">{iss.comment}</p>
                        {iss.suggestion && (
                          <pre className="p-2 rounded bg-[#0A0A0D] border border-[#222228] font-mono text-[11px] text-[#4CC38A] whitespace-pre-wrap">
                            {iss.suggestion}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          )}
        </div>

        {/* Minor Accordion */}
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setOpenMinor((v) => !v)}
            className="w-full flex items-center gap-2 text-left py-1 rounded hover:bg-white/[0.03] transition"
          >
            {openMinor ? (
              <ChevronDown className="h-3.5 w-3.5 text-[#7E7E87]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-[#7E7E87]" />
            )}
            <span className="font-medium text-[#F5A524]">Minor</span>
            <span className="text-[#7E7E87] font-mono">· {totalMinor}</span>
          </button>

          {openMinor && (
            <div className="pl-5 space-y-2">
              {totalMinor === 0 ? (
                <div className="text-[11.5px] text-[#7E7E87]">No minor issues found.</div>
              ) : (
                minorIssues.map((iss, idx) => {
                  const key = `min-${idx}`;
                  const singlePrompt = `Fix [${iss.severity}] at ${iss.path}:${iss.line} — ${iss.title}:\n${iss.comment}${
                    iss.suggestion ? `\nSuggested fix:\n${iss.suggestion}` : ""
                  }`;
                  return (
                    <div
                      key={key}
                      className="p-3 rounded-lg border border-[#282832] bg-[#101014] space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                        <span className="text-white truncate">
                          {iss.path}:{iss.line}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyPrompt(singlePrompt, key)}
                          className="inline-flex items-center gap-1 text-[10.5px] text-[#A1A1AA] hover:text-white shrink-0"
                        >
                          {copiedIssueIdx === key ? (
                            <Check className="h-3 w-3 text-[#4CC38A]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          {copiedIssueIdx === key ? "Copied" : "Copy fix prompt"}
                        </button>
                      </div>
                      <div className="font-medium text-[#FDE68A]">{iss.title}</div>
                      <p className="text-[#B4B4BE] leading-relaxed">{iss.comment}</p>
                      {iss.suggestion && (
                        <pre className="p-2 rounded bg-[#0A0A0D] border border-[#222228] font-mono text-[11px] text-[#4CC38A] whitespace-pre-wrap">
                          {iss.suggestion}
                        </pre>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Pre-merge checks Accordion */}
        {preMergeChecks.length > 0 && (
          <div className="pt-1 space-y-2">
            <button
              type="button"
              onClick={() => setOpenPreMerge((v) => !v)}
              className="w-full flex items-center gap-2 text-left py-1 rounded hover:bg-white/[0.03] transition"
            >
              {openPreMerge ? (
                <ChevronDown className="h-3.5 w-3.5 text-[#7E7E87]" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-[#7E7E87]" />
              )}
              <span className="font-medium text-white">Pre-merge checks:</span>
              {failedChecks > 0 ? (
                <span className="inline-flex items-center gap-1 text-[#FF8A8E] font-mono">
                  <XCircle className="h-3.5 w-3.5 text-[#E5484D]" /> {failedChecks}
                </span>
              ) : warnChecks > 0 ? (
                <span className="inline-flex items-center gap-1 text-[#F5A524] font-mono">
                  <AlertTriangle className="h-3.5 w-3.5 text-[#F5A524]" /> {warnChecks}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[#4CC38A] font-mono">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#30A46C]" /> {preMergeChecks.length}
                </span>
              )}
            </button>

            {openPreMerge && (
              <div className="pl-5 space-y-1.5">
                {preMergeChecks.map((chk) => (
                  <div
                    key={chk.id}
                    className="flex items-start gap-2.5 p-2.5 rounded-lg border border-[#22222A] bg-[#101014]"
                  >
                    {chk.status === "PASS" ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#30A46C] shrink-0 mt-0.5" />
                    ) : chk.status === "FAIL" ? (
                      <XCircle className="h-3.5 w-3.5 text-[#E5484D] shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-[#F5A524] shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <div className="font-medium text-white">{chk.name}</div>
                      <div className="text-[11px] text-[#9A9AA3] mt-0.5">{chk.detail}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Prompt to fix all issues */}
      <div className="px-4 py-3 space-y-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setOpenFixPrompt((v) => !v)}
            className="inline-flex items-center gap-2 text-left text-[#E4E4E7] hover:text-white transition"
          >
            {openFixPrompt ? (
              <ChevronDown className="h-3.5 w-3.5 text-[#7E7E87]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-[#7E7E87]" />
            )}
            <Bot className="h-3.5 w-3.5 text-[#A1A1AA]" />
            <span className="font-medium">Prompt to fix all issues</span>
          </button>

          <button
            type="button"
            onClick={() => handleCopyPrompt(fixAllPrompt)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#2A2A32] bg-[#191920] hover:border-[#42424E] text-[11px] text-[#D4D4D8] transition shrink-0"
          >
            {copiedPrompt ? (
              <Check className="h-3 w-3 text-[#4CC38A]" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            {copiedPrompt ? "Copied" : "Copy prompt"}
          </button>
        </div>

        {openFixPrompt && (
          <pre className="p-3 rounded-lg bg-[#0D0D10] border border-[#222228] font-mono text-[11px] text-[#D4D4D8] whitespace-pre-wrap leading-relaxed max-h-56 overflow-y-auto">
            {fixAllPrompt}
          </pre>
        )}
      </div>

      {/* Walkthrough + Changes + Highlights */}
      {evaluation.aiSummary && (
        <div className="p-4 space-y-3 text-xs">
          <div className="text-[11px] font-mono uppercase tracking-wider text-[#F97316]">
            Walkthrough
          </div>
          <p className="text-[#E4E4E7] leading-relaxed">{evaluation.aiSummary}</p>

          {evaluation.aiWalkthrough && evaluation.aiWalkthrough.length > 0 && (
            <div className="rounded-lg border border-[#22222A] overflow-hidden">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-[#191920] text-[#8E8E98] font-mono">
                  <tr>
                    <th className="px-3 py-1.5 font-medium">File</th>
                    <th className="px-3 py-1.5 font-medium">Change Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#202028] text-[#D4D4D8]">
                  {evaluation.aiWalkthrough.map((w, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-mono text-white align-top whitespace-nowrap">
                        {w.file}
                      </td>
                      <td className="px-3 py-2 leading-relaxed">{w.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {evaluation.aiHighlights && evaluation.aiHighlights.length > 0 && (
            <ul className="space-y-1 text-[11.5px] text-[#A1A1AA] list-disc list-inside">
              {evaluation.aiHighlights.map((h, idx) => (
                <li key={idx}>{h}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Review Info Footer */}
      <div className="px-4 py-2.5 text-xs bg-[#121216]">
        <button
          type="button"
          onClick={() => setOpenReviewInfo((v) => !v)}
          className="inline-flex items-center gap-1.5 text-[11.5px] text-[#8E8E98] hover:text-white transition"
        >
          {openReviewInfo ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          <Info className="h-3.5 w-3.5" />
          <span>Review info</span>
        </button>

        {openReviewInfo && (
          <div className="mt-2 pl-5 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono text-[#A1A1AA]">
            <div>
              <div className="text-[#6E6E77]">MODEL</div>
              <div className="text-white truncate">
                {evaluation.reviewMeta?.model || evaluation.aiModel || "AST only"}
              </div>
            </div>
            <div>
              <div className="text-[#6E6E77]">FILES REVIEWED</div>
              <div className="text-white">{evaluation.reviewMeta?.filesReviewed ?? 1}</div>
            </div>
            <div>
              <div className="text-[#6E6E77]">IGNORED (.reviewer.yml)</div>
              <div className="text-white">{evaluation.reviewMeta?.filesIgnored ?? 0}</div>
            </div>
            <div>
              <div className="text-[#6E6E77]">CHUNKS</div>
              <div className="text-white">{evaluation.reviewMeta?.chunksProcessed ?? 1}</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
