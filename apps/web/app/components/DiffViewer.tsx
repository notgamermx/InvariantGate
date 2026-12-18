import React, { useState } from "react";
import type { EvaluationResult } from "@invariantgate/core";
import { Check, Pencil, Play } from "lucide-react";

interface DiffViewerProps {
  filePath: string;
  language: string;
  code: string;
  evaluation: EvaluationResult | null;
  loading: boolean;
  onChangeCode: (next: string) => void;
  onRun: () => void;
}

export default function DiffViewer({
  filePath,
  language,
  code,
  evaluation,
  loading,
  onChangeCode,
  onRun,
}: DiffViewerProps) {
  const [editing, setEditing] = useState(false);
  const safeCode = typeof code === "string" ? code : "";
  const lines = safeCode.split("\n");

  const signalsByLine = new Map<number, NonNullable<EvaluationResult["signals"]>[number]>();
  if (evaluation) {
    for (const sig of evaluation.signals) {
      if (sig.parser === "tree-sitter") {
        signalsByLine.set(sig.line, sig);
      }
    }
  }

  const violationsByLine = new Map<number, NonNullable<EvaluationResult["violations"]>[number]>();
  if (evaluation) {
    for (const v of evaluation.violations) {
      violationsByLine.set(v.line, v);
    }
  }

  const aiIssuesByLine = new Map<number, NonNullable<EvaluationResult["aiIssues"]>>();
  if (evaluation?.aiIssues) {
    for (const iss of evaluation.aiIssues) {
      if (!iss.path || iss.path === filePath) {
        const list = aiIssuesByLine.get(iss.line) ?? [];
        list.push(iss);
        aiIssuesByLine.set(iss.line, list);
      }
    }
  }

  const isUnifiedDiff = lines.some((l) => /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(l));
  let runningRightLine = 0;
  const renderedRows = lines.map((lineText, idx) => {
    if (!isUnifiedDiff) {
      return {
        key: idx,
        lineNum: idx + 1,
        marker: "+" as "+" | "-" | " " | "@",
        text: lineText,
      };
    }
    const hunk = lineText.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      runningRightLine = Number(hunk[1]);
      return { key: idx, lineNum: null as number | null, marker: "@" as const, text: lineText };
    }
    if (lineText.startsWith("+")) {
      const ln = runningRightLine++;
      return { key: idx, lineNum: ln, marker: "+" as const, text: lineText.slice(1) };
    }
    if (lineText.startsWith("-")) {
      return { key: idx, lineNum: null as number | null, marker: "-" as const, text: lineText.slice(1) };
    }
    const ln = runningRightLine > 0 ? runningRightLine++ : idx + 1;
    return {
      key: idx,
      lineNum: ln,
      marker: " " as const,
      text: lineText.startsWith(" ") ? lineText.slice(1) : lineText,
    };
  });

  return (
    <div className="flex flex-col border border-[#222222] bg-[#0D0D0D] rounded-md overflow-hidden">
      <div className="h-10 px-3.5 bg-[#121212] border-b border-[#222222] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-[11px] font-mono uppercase px-1.5 py-0.5 rounded bg-[#1B1B1B] text-[#888888] border border-[#2A2A2A]">
            {language || "text"}
          </span>
          <span className="font-mono text-xs text-[#D4D4D4] truncate">
            {filePath || "No file path recorded"}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setEditing((v) => !v)}
            className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded border transition ${
              editing
                ? "bg-[#1F1F1F] border-[#404040] text-white"
                : "bg-transparent border-[#262626] text-[#999999] hover:text-white hover:border-[#3A3A3A]"
            }`}
          >
            {editing ? <Check className="h-3 w-3" /> : <Pencil className="h-3 w-3" />}
            {editing ? "Done" : "Edit"}
          </button>

          <button
            onClick={onRun}
            disabled={loading}
            className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded bg-[#EDEDED] text-[#0A0A0A] hover:bg-white transition disabled:opacity-50"
          >
            <Play className="h-3 w-3 fill-current" />
            {loading ? "Parsing..." : "Run Gate"}
          </button>
        </div>
      </div>

      {editing ? (
        <textarea
          value={safeCode}
          onChange={(e) => onChangeCode(e.target.value)}
          spellCheck={false}
          rows={Math.max(14, lines.length + 2)}
          className="w-full bg-[#0A0A0A] text-[12.5px] font-mono text-[#E5E5E5] p-4 focus:outline-none leading-6 resize-y"
        />
      ) : safeCode.trim().length === 0 ? (
        <div className="bg-[#0A0A0A] px-4 py-8 text-center space-y-2">
          <p className="text-xs text-[#8E8E98]">
            No diff source was stored for this historical evaluation.
          </p>
          <button
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded border border-[#2A2A32] bg-[#141418] text-[#E4E4E7] hover:border-[#42424E] transition"
          >
            <Pencil className="h-3 w-3" />
            Paste or Edit Code
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto bg-[#0A0A0A] py-2 font-mono text-[12.5px] leading-6">
          {renderedRows.map((row) => {
            const lineNum = row.lineNum;
            const sig = lineNum ? signalsByLine.get(lineNum) : undefined;
            const violation = lineNum ? violationsByLine.get(lineNum) : undefined;
            const lineAiIssues = lineNum ? aiIssuesByLine.get(lineNum) ?? [] : [];
            const isUnknownLine =
              !violation && sig && evaluation?.verdict === "NEEDS_OWNER_VERIFICATION";
            const isSafeSignal = !violation && sig && evaluation?.verdict === "APPROVE";

            const rowHighlight =
              row.marker === "@"
                ? "bg-[#151822] text-[#7DA2FF] border-l-2 border-[#3B82F6]/60"
                : violation
                ? "bg-[#E5484D]/[0.11] border-l-2 border-[#E5484D]"
                : lineAiIssues.length > 0
                ? "bg-[#F97316]/[0.10] border-l-2 border-[#F97316]"
                : isUnknownLine
                ? "bg-[#F5A524]/[0.09] border-l-2 border-[#F5A524]"
                : isSafeSignal || (isUnifiedDiff && row.marker === "+")
                ? "bg-[#30A46C]/[0.09] border-l-2 border-[#30A46C]/60"
                : isUnifiedDiff && row.marker === "-"
                ? "bg-[#E5484D]/[0.07] border-l-2 border-[#E5484D]/40"
                : "border-l-2 border-transparent hover:bg-white/[0.02]";

            return (
              <React.Fragment key={row.key}>
                <div className={`flex items-start px-3 ${rowHighlight}`}>
                  <span className="w-10 shrink-0 select-none text-right pr-3 text-[11px] text-[#525252] tabular-nums">
                    {lineNum ?? ""}
                  </span>
                  <span
                    className={`w-4 shrink-0 select-none ${
                      row.marker === "+"
                        ? "text-[#4CC38A]"
                        : row.marker === "-"
                        ? "text-[#FF8A8E]"
                        : "text-[#525252]"
                    }`}
                  >
                    {violation ? "!" : isUnknownLine ? "?" : row.marker === "@" ? "" : row.marker}
                  </span>
                  <pre className="whitespace-pre text-[#DCDCDC]">{row.text || " "}</pre>
                </div>

                {(violation || isUnknownLine) && (
                  <div className="mx-3 my-2 ml-12 rounded border border-[#2A2A2A] bg-[#121212] overflow-hidden">
                    <div
                      className={`px-3 py-1.5 text-[11px] flex items-center justify-between border-b border-[#222222] ${
                        violation
                          ? "bg-[#E5484D]/[0.1] text-[#FF8A8E]"
                          : "bg-[#F5A524]/[0.1] text-[#F8C568]"
                      }`}
                    >
                      <span className="font-semibold">
                        {violation
                          ? `${violation.invariantCode} · ${violation.invariantName}`
                          : `C6 EPISTEMIC GATE · ${sig?.kind} (${sig?.symbol})`}
                      </span>
                      <span className="text-[10px] opacity-80">Tree-sitter AST · line {lineNum}</span>
                    </div>
                    <div className="px-3 py-2 text-xs font-sans text-[#CCCCCC] leading-relaxed">
                      {violation
                        ? violation.proofSummary
                        : evaluation?.epistemicQuestions[0]?.contextSummary ??
                          "Required graph property is UNKNOWN — escalated to CODEOWNERS."}
                    </div>
                  </div>
                )}

                {lineAiIssues.map((iss, aiIdx) => (
                  <div
                    key={aiIdx}
                    className="mx-3 my-2 ml-12 rounded-lg border border-[#F97316]/35 bg-[#141418] overflow-hidden"
                  >
                    <div className="px-3 py-1.5 text-[11px] flex items-center justify-between border-b border-[#24242C] bg-[#F97316]/[0.08] text-[#FDBA74]">
                      <span className="font-semibold">
                        {iss.severity}
                        {iss.category ? ` · ${iss.category}` : ""} — {iss.title}
                      </span>
                      <span className="text-[10px] opacity-80">AI Inline Review · L{lineNum}</span>
                    </div>
                    <div className="px-3 py-2 text-xs font-sans text-[#D4D4D8] leading-relaxed space-y-1.5">
                      <p>{iss.comment}</p>
                      {iss.suggestion && (
                        <div className="p-2 rounded bg-[#0D0D10] border border-[#24242C] font-mono text-[11px] text-[#4CC38A] whitespace-pre-wrap">
                          {iss.suggestion}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}
