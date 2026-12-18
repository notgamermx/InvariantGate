import React, { useState } from "react";
import { Link, useNavigate } from "react-router";
import type { MetaFunction } from "react-router";
import { HelpCircle, ShieldAlert } from "lucide-react";
import { useAppLayout } from "./_app";

export const meta: MetaFunction = () => [{ title: "Triage — InvariantGate" }];

export default function TriageRoute() {
  const { snapshot, setSnapshot, evaluations, setSelectedEvalId, setNotice } = useAppLayout();
  const navigate = useNavigate();
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const openQuestions = snapshot.openQuestions;
  const blockedEvaluations = evaluations.filter((e) => e.verdict === "BLOCK");
  const triageCount = openQuestions.length + blockedEvaluations.length;

  const handleResolveQuestion = async (
    questionId: string,
    optionId: string,
    ownerHandle: string
  ) => {
    setResolvingId(optionId);
    try {
      const res = await fetch("/api/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId, optionId, actor: ownerHandle }),
      });
      const data = (await res.json()) as any;
      if (data.snapshot) setSnapshot(data.snapshot);
      if (data.resolution?.compiledInvariantCode) {
        setNotice({
          kind: "info",
          text: `Recorded ${ownerHandle}'s decision → compiled rule ${data.resolution.compiledInvariantCode}`,
        });
      }
    } finally {
      setResolvingId(null);
    }
  };

  return (
    <div className="p-6 max-w-4xl space-y-6">
      {triageCount === 0 ? (
        <div className="py-12 flex justify-center">
          <div className="cr-dot-card w-full max-w-[520px] rounded-2xl border border-[#26262C] p-10 text-center space-y-4">
            <div className="h-10 w-10 rounded-xl bg-[#222228] border border-[#303038] flex items-center justify-center mx-auto">
              <HelpCircle className="h-4 w-4 text-[#D4D4D8]" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-[15px] font-semibold text-white">Action inbox is clear</h2>
              <p className="text-[13px] text-[#9A9AA3] leading-relaxed">
                Blocked invariant violations and open C6 owner verification questions will appear here
                for 1-click resolution.
              </p>
            </div>
            <Link
              to="/?tab=check"
              className="inline-flex items-center justify-center h-9 px-4 rounded-lg bg-white hover:bg-neutral-200 text-[#0B0B0D] text-[13px] font-medium transition"
            >
              Check a PR
            </Link>
          </div>
        </div>
      ) : (
        <>
          {openQuestions.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-xs font-mono uppercase tracking-wider text-[#F5A524]">
                Pending Owner Verifications ({openQuestions.length})
              </h3>
              {openQuestions.map((q) => (
                <div
                  key={q.id}
                  className="rounded-xl border border-[#282830] bg-[#16161A] p-5 space-y-3"
                >
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-[#F5A524]">
                      PR #{q.prNumber} · {q.invariantCode}
                    </span>
                    <span className="text-[#9A9AA3]">{q.ownerHandle}</span>
                  </div>
                  <div className="text-sm font-medium text-white">{q.question}</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    {q.options.map((opt) => (
                      <button
                        key={opt.id}
                        disabled={resolvingId !== null}
                        onClick={() => handleResolveQuestion(q.id, opt.id, q.ownerHandle)}
                        className="text-left p-3 rounded-lg border border-[#2B2B34] bg-[#111114] hover:border-white transition space-y-1"
                      >
                        <div className="text-xs font-medium text-white">{opt.label}</div>
                        <div className="text-[11px] text-[#8E8E98]">{opt.description}</div>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {blockedEvaluations.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-xs font-mono uppercase tracking-wider text-[#FF8A8E]">
                Blocked PR Files ({blockedEvaluations.length})
              </h3>
              {blockedEvaluations.map((ev) => (
                <div
                  key={ev.id}
                  className="rounded-xl border border-[#E5484D]/30 bg-[#16161A] p-4 flex items-center justify-between gap-4"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 text-xs font-mono text-white">
                      <ShieldAlert className="h-3.5 w-3.5 text-[#E5484D] shrink-0" />
                      <span>
                        PR #{ev.prNumber} · {ev.filePath}
                      </span>
                    </div>
                    <div className="text-xs text-[#9A9AA3] truncate">{ev.summary}</div>
                  </div>
                  <button
                    onClick={() => {
                      setSelectedEvalId(ev.id);
                      navigate("/");
                    }}
                    className="h-8 px-3 rounded-lg bg-[#222229] hover:bg-[#2E2E37] text-xs text-white shrink-0"
                  >
                    Inspect Diff
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
