import type { ExtractedSignal } from "./types.js";

export interface TtlInfo {
  ttlSeconds: number | null;
  ttlSource: "LITERAL" | "CONSTANT" | "UNKNOWN";
}

interface ScopedFunctionBlock {
  name: string;
  startLine: number;
  endLine: number;
  bodyText: string;
}

/**
 * Extracts cache TTL from call arguments and enclosing/file constant declarations.
 * Never invents a default TTL (e.g. 300s) when the TTL cannot be determined.
 */
export function extractTtlInfo(
  argsText: string,
  scopeText: string,
  calleeName = ""
): TtlInfo {
  // Explicit psetex(key, ms, value)
  const psetexMatch = argsText.match(/^\s*\(?[^,]+,\s*(\d+)\s*,/);
  if (psetexMatch && /\bpsetex\b/i.test(calleeName)) {
    return { ttlSeconds: Number(psetexMatch[1]) / 1000, ttlSource: "LITERAL" };
  }

  // Literal numeric TTL: setex(key, 300, payload), { ttl: 300 }, { ex: 300 }, 'EX', 300
  const literalMatch =
    argsText.match(/,\s*(\d+)\s*,/) ??
    argsText.match(/,\s*(\d+)\s*\)?\s*$/) ??
    argsText.match(/\b(?:ttl|ex)\s*:\s*(\d+)/i) ??
    argsText.match(/["']EX["']\s*,\s*(\d+)/i);
  if (literalMatch) {
    return { ttlSeconds: Number(literalMatch[1]), ttlSource: "LITERAL" };
  }

  // Identifier TTL resolved from const/let/var declaration in scopeText
  const identMatch =
    argsText.match(/,\s*([a-zA-Z_$][a-zA-Z0-9_$]*)\s*,/) ??
    argsText.match(/\b(?:ttl|ex)\s*:\s*([a-zA-Z_$][a-zA-Z0-9_$]*)/i) ??
    argsText.match(/["']EX["']\s*,\s*([a-zA-Z_$][a-zA-Z0-9_$]*)/i);
  if (identMatch) {
    const ident = identMatch[1];
    const declRx = new RegExp(`\\b(?:const|let|var)\\s+${ident}\\s*=\\s*(\\d+)\\b`);
    const declMatch = scopeText.match(declRx);
    if (declMatch) {
      return { ttlSeconds: Number(declMatch[1]), ttlSource: "CONSTANT" };
    }
  }

  return { ttlSeconds: null, ttlSource: "UNKNOWN" };
}

/**
 * Finds brace-delimited function/method blocks so signal metadata (like auth context)
 * is evaluated strictly inside the enclosing function rather than across the entire file.
 */
function scanFunctionBlocks(lines: string[]): ScopedFunctionBlock[] {
  const blocks: ScopedFunctionBlock[] = [];
  const stack: Array<{ name: string; startLine: number; startDepth: number }> = [];
  let depth = 0;

  const stripStringsAndComments = (line: string): string =>
    line
      .replace(/\/\/.*$/, "")
      .replace(/"(?:\\.|[^"\\])*"/g, '""')
      .replace(/'(?:\\.|[^'\\])*'/g, "''")
      .replace(/`(?:\\.|[^`\\])*`/g, "``");

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const sanitized = stripStringsAndComments(raw);
    const fnMatch =
      raw.match(/(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([a-zA-Z0-9_$]+)/) ??
      raw.match(/(?:export\s+)?(?:const|let|var)\s+([a-zA-Z0-9_$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[a-zA-Z0-9_$]+)\s*=>\s*\{/) ??
      raw.match(/(?:public|private|protected)\s+(?:static\s+)?(?:synchronized\s+)?[\w<>\[\]]+\s+([a-zA-Z0-9_$]+)\s*\(/) ??
      raw.match(/^\s*(?:async\s+)?([a-zA-Z0-9_$]+)\s*\([^)]*\)\s*\{/);

    const opens = (sanitized.match(/\{/g) ?? []).length;
    const closes = (sanitized.match(/\}/g) ?? []).length;

    if (fnMatch && !["if", "for", "while", "switch", "catch", "try"].includes(fnMatch[1])) {
      if (opens > 0) {
        stack.push({ name: fnMatch[1], startLine: i + 1, startDepth: depth + 1 });
      }
    }

    depth += opens - closes;

    while (stack.length > 0 && depth < stack[stack.length - 1].startDepth) {
      const finished = stack.pop()!;
      blocks.push({
        name: finished.name,
        startLine: finished.startLine,
        endLine: i + 1,
        bodyText: lines.slice(finished.startLine - 1, i + 1).join("\n"),
      });
    }
  }

  // Close any unclosed trailing blocks (e.g. partial diff snippets)
  while (stack.length > 0) {
    const unfinished = stack.pop()!;
    blocks.push({
      name: unfinished.name,
      startLine: unfinished.startLine,
      endLine: lines.length,
      bodyText: lines.slice(unfinished.startLine - 1).join("\n"),
    });
  }

  return blocks;
}

function getEnclosingScope(
  blocks: ScopedFunctionBlock[],
  lines: string[],
  lineNum: number
): { name: string; bodyText: string } {
  const containing = blocks.filter((b) => lineNum >= b.startLine && lineNum <= b.endLine);
  if (containing.length > 0) {
    // Pick the innermost (smallest span) enclosing function block
    containing.sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine));
    return { name: containing[0].name, bodyText: containing[0].bodyText };
  }
  const start = Math.max(0, lineNum - 6);
  const end = Math.min(lines.length, lineNum + 5);
  return { name: "<module>", bodyText: lines.slice(start, end).join("\n") };
}

/**
 * Edge-safe (Cloudflare Workers V8 isolate) heuristic code signal extractor.
 * Requires zero filesystem reads or native addons; supports TS/JS, Java, and YAML.
 * Honestly emits parser: "edge-heuristic" (never mislabeled as "tree-sitter").
 */
export function parseCodeSignalsEdge(
  code: string,
  language: "typescript" | "javascript" | "java" | "yaml",
  filePath: string
): ExtractedSignal[] {
  const signals: ExtractedSignal[] = [];
  const lines = code.split(/\r?\n/);
  let seq = 1;

  if (language === "yaml") {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s*replicas\s*:\s*(\d+)\s*(?:#.*)?$/);
      if (m) {
        signals.push({
          id: `sig-${seq++}`,
          kind: "REPLICA_CONFIG",
          parser: "edge-heuristic",
          language: "yaml",
          filePath,
          line: i + 1,
          endLine: i + 1,
          symbol: "spec.replicas",
          snippet: lines[i].trim(),
          metadata: { replicas: Number(m[1]) },
        });
      }
    }
    return signals;
  }

  const blocks = scanFunctionBlocks(lines);
  const AUTH_TOKEN_RX = /role_permissions|permissions|auth_critical|org_scopes|acl/i;
  const PUBLIC_PROFILE_RX = /public_profile/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    const scope = getEnclosingScope(blocks, lines, lineNum);

    if (language === "typescript" || language === "javascript") {
      if (/\b(redis|cache)\.(setex|set|psetex)\s*\(/i.test(line)) {
        const callSlice = lines.slice(i, Math.min(lines.length, i + 4)).join(" ");
        const calleeMatch = callSlice.match(/\b((?:redis|cache)\.(?:setex|set|psetex))\s*\(/i);
        const argsMatch = callSlice.match(/\b(?:redis|cache)\.(?:setex|set|psetex)\s*\(([\s\S]*?)\)/i);
        const argsText = argsMatch ? argsMatch[1] : line;
        const ttlInfo = extractTtlInfo(argsText, `${scope.bodyText}\n${code}`, calleeMatch?.[1] ?? "");
        const fnHasAuth = AUTH_TOKEN_RX.test(scope.bodyText);
        const fnPublicOnly = PUBLIC_PROFILE_RX.test(scope.bodyText);

        signals.push({
          id: `sig-${seq++}`,
          kind: "CACHE_WRITE",
          parser: "edge-heuristic",
          language,
          filePath,
          line: lineNum,
          endLine: lineNum,
          symbol: scope.name,
          snippet: line.trim(),
          metadata: {
            ttlSeconds: ttlInfo.ttlSeconds,
            ttlSource: ttlInfo.ttlSource,
            enclosingFunction: scope.name,
            cachesAuthFields: fnHasAuth && !fnPublicOnly,
            publicProfileOnly: fnPublicOnly,
          },
        });
      }

      if (/\b(retryWithBackoff|pRetry|axiosRetry|withRetry|retry)\s*\(/i.test(line)) {
        const windowText = lines.slice(i, Math.min(lines.length, i + 12)).join("\n");
        const urlMatch = windowText.match(/["'`](https?:\/\/[^"'`]+|\/v\d+\/[^"'`]+)["'`]/);
        const maxRetriesMatch = windowText.match(/maxRetries\s*:\s*(\d+)|retries\s*:\s*(\d+)/i);
        signals.push({
          id: `sig-${seq++}`,
          kind: "AUTO_RETRY",
          parser: "edge-heuristic",
          language,
          filePath,
          line: lineNum,
          endLine: lineNum,
          symbol: scope.name,
          snippet: line.trim(),
          metadata: {
            targetUrl: urlMatch ? urlMatch[1] : "unknown",
            maxRetries: maxRetriesMatch ? Number(maxRetriesMatch[1] ?? maxRetriesMatch[2]) : 3,
          },
        });
      }

      if (/\bnew\s+(Mutex|Semaphore|LocalLock|AsyncLock)\s*\(/.test(line)) {
        signals.push({
          id: `sig-${seq++}`,
          kind: "LOCAL_LOCK",
          parser: "edge-heuristic",
          language,
          filePath,
          line: lineNum,
          endLine: lineNum,
          symbol: scope.name,
          snippet: line.trim(),
          metadata: { lockType: "in-memory Mutex", scope: "process-local" },
        });
      }
    } else if (language === "java") {
      if (/\bsynchronized\b/.test(line) || /\bnew\s+ReentrantLock\b/.test(line)) {
        signals.push({
          id: `sig-${seq++}`,
          kind: "LOCAL_LOCK",
          parser: "edge-heuristic",
          language: "java",
          filePath,
          line: lineNum,
          endLine: lineNum,
          symbol: `${scope.name}()`,
          snippet: line.trim(),
          metadata: {
            lockType: /\bReentrantLock\b/.test(line)
              ? "java.util.concurrent.locks.ReentrantLock"
              : "JVM synchronized",
            scope: "jvm-local",
          },
        });
      }
    }
  }

  return signals;
}
