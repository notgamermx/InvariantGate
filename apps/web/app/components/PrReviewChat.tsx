import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import type { EvaluationResult } from "@invariantgate/core/edge";
import { Bot, Loader2, Send, Sparkles, User } from "lucide-react";

interface PrReviewChatProps {
  evaluation: EvaluationResult;
  aiBaseUrl: string;
  aiModel: string;
  aiApiKey: string;
}

interface ChatMessage {
  role: "assistant" | "user";
  content: string;
  mode?: "ai" | "local";
}

function signalTitleAndStory(kind: string, symbol: string, line: number): { title: string; story: string; fix: string } {
  switch (kind) {
    case "SQL_INJECTION":
      return {
        title: `Database safety bug (SQL Injection) — line ${line}`,
        story: `In \`${symbol}()\`, user input is pasted straight into a database command. Someone could type tricky input to sneak in extra commands and read or change records they shouldn't.`,
        fix: "Use query placeholders (like `$1` or `?`) instead of joining strings with `+`.",
      };
    case "MISSING_AUTHZ":
      return {
        title: `Missing permission check — line ${line}`,
        story: `In \`${symbol}()\`, a user parameter is passed in, but the code never checks if that person is actually allowed to view or change this item. Someone could try another user's ID and see their data.`,
        fix: "Verify the current user owns this record (or is an admin) before reading or changing it.",
      };
    case "LOCAL_LOCK":
      return {
        title: `Single-server lock risk — line ${line}`,
        story: `In \`${symbol}()\`, the lock only lives in this one running app copy's memory. If you run more than one server copy, both servers can touch the same account at once.`,
        fix: "Confirm whether this runs on multiple servers. If yes, use a database lock or shared Redis lock.",
      };
    case "CACHE_WRITE":
      return {
        title: `Stale permissions cache risk — line ${line}`,
        story: `In \`${symbol}()\`, data is saved in a cache for a few minutes. If permissions are cached and an admin revokes someone's access, they might keep that access until the timer runs out.`,
        fix: "Don't cache live permissions, or clear the cache entry immediately whenever permissions change.",
      };
    case "AUTO_RETRY":
      return {
        title: `Double-charge / duplicate retry risk — line ${line}`,
        story: `In \`${symbol}()\`, a failed call is retried automatically. If the first attempt actually worked (like charging a card) but took too long to answer, retrying can run it twice.`,
        fix: "Attach a unique idempotency key so the target service ignores duplicate retries.",
      };
    default:
      return {
        title: `Flagged code pattern (${kind}) — line ${line}`,
        story: `Found inside \`${symbol}()\` at line ${line}.`,
        fix: "Review this line carefully before merging.",
      };
  }
}

export function buildPlainEnglishOverview(evaluation: EvaluationResult): string {
  const verdict = evaluation.deterministicVerdict ?? evaluation.verdict;
  const signals = evaluation.signals ?? [];
  const questions = evaluation.epistemicQuestions ?? [];
  const aiIssues = evaluation.aiIssues ?? [];
  const lines: string[] = [];

  if (verdict === "BLOCK") {
    lines.push(
      `Bottom line: Don't merge PR #${evaluation.prNumber} yet. We found ${evaluation.violations.length} confirmed problem(s) in \`${evaluation.filePath}\`.`
    );
  } else if (verdict === "NEEDS_OWNER_VERIFICATION") {
    lines.push(
      `Bottom line: Pause before merging PR #${evaluation.prNumber}. We spotted something risky and need ${questions.length} quick answer(s) from your team before approving.`
    );
  } else {
    lines.push(
      `Bottom line: No hard rule problems were proven in \`${evaluation.filePath}\` for PR #${evaluation.prNumber}.`
    );
  }

  if (evaluation.aiSummary) {
    lines.push("", `What this PR does: ${evaluation.aiSummary}`);
  }

  if (signals.length > 0) {
    lines.push("", "What we found (in plain words):");
    signals.forEach((sig, i) => {
      const info = signalTitleAndStory(sig.kind, sig.symbol, sig.line);
      lines.push(
        "",
        `${i + 1}. ${info.title}`,
        `   What's wrong: ${info.story}`,
        `   How to fix: ${info.fix}`
      );
    });
  }

  if (aiIssues.length > 0) {
    lines.push("", `Extra AI notes (${aiIssues.length}):`);
    aiIssues.forEach((iss) => {
      lines.push(
        `- Line ${iss.line} — ${iss.title}: ${iss.comment}${
          iss.suggestion ? ` (Fix: ${iss.suggestion})` : ""
        }`
      );
    });
  }

  if (questions.length > 0) {
    lines.push("", `Questions to confirm with your team (${questions.length}):`);
    questions.forEach((q) => {
      lines.push(`- Ask ${q.ownerHandle}: ${q.question}`);
    });
  }

  if (!evaluation.aiModel && !evaluation.reviewMeta?.model) {
    lines.push(
      "",
      "Note: No AI API key is set, so this summary came from our built-in checks. You can still ask questions below, or add a key in Settings for full AI chat."
    );
  }

  return lines.join("\n");
}

const QUICK_PROMPTS = [
  "Explain all issues in simple words",
  "What happens if I merge this?",
  "How do I fix each problem?",
  "What do we need to check with the team?",
];

export default function PrReviewChat({
  evaluation,
  aiBaseUrl,
  aiModel,
  aiApiKey,
}: PrReviewChatProps) {
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      role: "assistant",
      content: buildPlainEnglishOverview(evaluation),
      mode: evaluation.aiModel ? "ai" : "local",
    },
  ]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMessages([
      {
        role: "assistant",
        content: buildPlainEnglishOverview(evaluation),
        mode: evaluation.aiModel ? "ai" : "local",
      },
    ]);
    setInput("");
    setError(null);
  }, [evaluation.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  const sendQuestion = async (rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question || sending) return;

    const nextHistory = [...messages, { role: "user" as const, content: question }];
    setMessages(nextHistory);
    setInput("");
    setError(null);
    setSending(true);

    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          history: messages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
          evaluation,
          aiBaseUrl: aiApiKey.trim() ? aiBaseUrl.trim() : undefined,
          aiApiKey: aiApiKey.trim() || undefined,
          aiModel: aiApiKey.trim() ? aiModel.trim() : undefined,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        mode?: "ai" | "local";
        answer?: string;
        warning?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.answer) {
        setError(data.error ?? "Could not get an answer. Please try again.");
        return;
      }
      const finalText = data.warning ? `${data.warning}\n\n${data.answer}` : data.answer;
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: finalText, mode: data.mode ?? "local" },
      ]);
    } catch {
      setError("Network error while sending message.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-[420px]">
      {/* Mode indicator */}
      <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-[#202028] text-[11px]">
        <span className="inline-flex items-center gap-1.5 text-[#A1A1AA]">
          <Sparkles className="h-3 w-3 text-[#F97316]" />
          {aiApiKey.trim() ? `AI Chat (${aiModel})` : "Plain-English Guide (no AI key needed)"}
        </span>
        {!aiApiKey.trim() && (
          <Link to="/settings" className="text-[#F8C568] hover:text-white underline shrink-0">
            Add AI key →
          </Link>
        )}
      </div>

      {/* Chat thread */}
      <div className="flex-1 overflow-y-auto space-y-3 pr-1">
        {messages.map((msg, idx) => {
          const isUser = msg.role === "user";
          return (
            <div
              key={idx}
              className={`flex items-start gap-2.5 ${isUser ? "flex-row-reverse" : ""}`}
            >
              <div
                className={`h-6 w-6 rounded-full border flex items-center justify-center shrink-0 mt-0.5 ${
                  isUser
                    ? "bg-[#24242E] border-[#383846] text-white"
                    : "bg-[#F97316]/15 border-[#F97316]/40 text-[#F97316]"
                }`}
              >
                {isUser ? <User className="h-3 w-3" /> : <Bot className="h-3 w-3" />}
              </div>
              <div
                className={`max-w-[90%] rounded-xl px-3 py-2.5 text-[12px] leading-relaxed whitespace-pre-wrap border ${
                  isUser
                    ? "bg-[#1E1E26] border-[#32323E] text-white"
                    : "bg-[#15151A] border-[#24242C] text-[#D8D8E0]"
                }`}
              >
                {msg.content}
              </div>
            </div>
          );
        })}

        {sending && (
          <div className="flex items-center gap-2 text-xs text-[#8E8E98] pl-8">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#F97316]" />
            Thinking in plain words...
          </div>
        )}

        {error && (
          <div className="p-2.5 rounded-lg border border-[#E5484D]/40 bg-[#E5484D]/10 text-[11px] text-[#FF8A8E]">
            {error}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Quick question chips */}
      <div className="pt-3 flex flex-wrap gap-1.5">
        {QUICK_PROMPTS.map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={sending}
            onClick={() => void sendQuestion(chip)}
            className="px-2.5 py-1 rounded-full text-[10.5px] border border-[#2A2A34] bg-[#141418] hover:border-[#F97316] hover:text-white text-[#A1A1AA] transition disabled:opacity-50"
          >
            {chip}
          </button>
        ))}
      </div>

      {/* Input box */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendQuestion(input);
        }}
        className="pt-2.5 flex items-center gap-2"
      >
        <input
          type="text"
          placeholder="Ask about any bug or fix in normal words..."
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={sending}
          className="flex-1 h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] focus:border-[#F97316] focus:outline-none text-xs text-white placeholder-[#6E6E77]"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="h-9 px-3 rounded-lg bg-white hover:bg-neutral-200 text-[#0B0B0D] inline-flex items-center justify-center transition disabled:opacity-45"
          title="Send message"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
    </div>
  );
}
