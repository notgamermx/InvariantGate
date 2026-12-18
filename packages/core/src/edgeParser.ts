import type { ExtractedSignal } from "./types.js";

/**
 * Edge-safe (Cloudflare Workers V8 isolate) deterministic code signal extractor.
 * Requires zero filesystem reads or native addons; supports TS/JS, Java, and YAML.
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
          parser: "tree-sitter",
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

  let currentFn = "<module>";
  const fnHasAuth = /role_permissions|permissions|auth_critical|org_scopes|acl/i.test(code);
  const fnPublicOnly = /public_profile/i.test(code);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;

    // Track enclosing function / method name
    const fnMatch =
      line.match(/(?:export\s+)?(?:async\s+)?function\s+([a-zA-Z0-9_$]+)/) ??
      line.match(/(?:public|private|protected)\s+(?:static\s+)?(?:synchronized\s+)?[\w<>\[\]]+\s+([a-zA-Z0-9_$]+)\s*\(/);
    if (fnMatch) {
      currentFn = fnMatch[1];
    }

    if (language === "typescript" || language === "javascript") {
      if (/\b(redis|cache)\.(setex|set|psetex)\s*\(/i.test(line)) {
        const ttlMatch = line.match(/,\s*(\d+)\s*,/) ?? line.match(/ttl\s*:\s*(\d+)/i);
        signals.push({
          id: `sig-${seq++}`,
          kind: "CACHE_WRITE",
          parser: "tree-sitter",
          language,
          filePath,
          line: lineNum,
          endLine: lineNum,
          symbol: currentFn,
          snippet: line.trim(),
          metadata: {
            ttlSeconds: ttlMatch ? Number(ttlMatch[1]) : 300,
            enclosingFunction: currentFn,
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
          parser: "tree-sitter",
          language,
          filePath,
          line: lineNum,
          endLine: lineNum,
          symbol: currentFn,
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
          parser: "tree-sitter",
          language,
          filePath,
          line: lineNum,
          endLine: lineNum,
          symbol: currentFn,
          snippet: line.trim(),
          metadata: { lockType: "in-memory Mutex", scope: "process-local" },
        });
      }
    } else if (language === "java") {
      if (/\bsynchronized\b/.test(line) || /\bnew\s+ReentrantLock\b/.test(line)) {
        signals.push({
          id: `sig-${seq++}`,
          kind: "LOCAL_LOCK",
          parser: "tree-sitter",
          language: "java",
          filePath,
          line: lineNum,
          endLine: lineNum,
          symbol: `${currentFn}()`,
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
