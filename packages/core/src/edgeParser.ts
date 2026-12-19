import type { ExtractedSignal } from "./types.js";

export interface TtlInfo {
  ttlSeconds: number | null;
  ttlSource: "LITERAL" | "CONSTANT" | "UNKNOWN";
}

interface ScopedFunctionBlock {
  name: string;
  paramsText: string;
  startLine: number;
  bodyStartLine: number;
  endLine: number;
  bodyText: string;
}

const AUTH_TOKEN_RX = /role_permissions|permissions|auth_critical|org_scopes|acl/i;
const PUBLIC_PROFILE_RX = /public_profile/i;
const LOCK_NAME_RX = /lock|mutex|inflight|in_flight|busy|semaphore|pending/i;
const CACHE_OBJ_RX = /\b([a-zA-Z0-9_$]*(?:redis|cache|memo|store))\.(setex|set|psetex|put)\s*\(/i;
const SENSITIVE_FN_RX = /invoice|order|account|payment|billing|secret|record|document|transfer|balance/i;
const AUTHZ_CHECK_RX = /ownerId|userId|role\b|permission|authorize|canAccess|assertOwner|forbidden|unauthorized|403/i;

/**
 * Safely evaluates simple numeric multiplication expressions such as "5 * 60 * 1000"
 * without using eval/Function.
 */
function evalSimpleProduct(expr: string): number | null {
  const cleaned = expr.trim();
  if (!/^\d+(?:\s*\*\s*\d+)*$/.test(cleaned)) return null;
  let product = 1;
  for (const part of cleaned.split("*")) {
    const n = Number(part.trim());
    if (!Number.isFinite(n) || n < 0) return null;
    product *= n;
  }
  return product;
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

  // Date.now() + 5 * 60 * 1000 (common Map/in-memory cache expiry pattern)
  const expiresAtMatch = argsText.match(
    /\b(?:expiresAt|expireAt|expiry|ttlUntil)\s*:\s*Date\.now\(\)\s*\+\s*(\d+(?:\s*\*\s*\d+)*)/i
  );
  if (expiresAtMatch) {
    const ms = evalSimpleProduct(expiresAtMatch[1]);
    if (ms !== null) {
      return { ttlSeconds: Math.round(ms / 1000), ttlSource: "LITERAL" };
    }
  }

  // Explicit millisecond fields: ttlMs / maxAgeMs
  const msFieldMatch = argsText.match(/\b(?:ttlMs|maxAgeMs)\s*:\s*(\d+(?:\s*\*\s*\d+)*)/i);
  if (msFieldMatch) {
    const ms = evalSimpleProduct(msFieldMatch[1]);
    if (ms !== null) {
      return { ttlSeconds: Math.round(ms / 1000), ttlSource: "LITERAL" };
    }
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
    const declRx = new RegExp(`\\b(?:const|let|var)\\s+${ident}\\s*=\\s*(\\d+(?:\\s*\\*\\s*\\d+)*)\\b`);
    const declMatch = scopeText.match(declRx);
    if (declMatch) {
      const val = evalSimpleProduct(declMatch[1]);
      if (val !== null) {
        return { ttlSeconds: val, ttlSource: "CONSTANT" };
      }
    }
  }

  return { ttlSeconds: null, ttlSource: "UNKNOWN" };
}

function stripStringsAndComments(line: string): string {
  return line
    .replace(/\/\/.*$/, "")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/`(?:\\.|[^`\\])*`/g, "``");
}

/**
 * Finds brace-delimited function/method blocks (including multi-line signatures!)
 * so signal metadata and parameter checks are evaluated strictly inside the enclosing function.
 */
function scanFunctionBlocks(lines: string[]): ScopedFunctionBlock[] {
  const blocks: ScopedFunctionBlock[] = [];
  const stack: Array<{
    name: string;
    paramsText: string;
    startLine: number;
    bodyStartLine: number;
    startDepth: number;
  }> = [];
  let depth = 0;
  let pendingSig: {
    name: string;
    startLine: number;
    sigLines: string[];
    parenDepth: number;
    seenOpenParen: boolean;
  } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const sanitized = stripStringsAndComments(raw);
    const opens = (sanitized.match(/\{/g) ?? []).length;
    const closes = (sanitized.match(/\}/g) ?? []).length;

    const sigStart =
      raw.match(/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([a-zA-Z0-9_$]+)\s*\(/) ??
      raw.match(/^\s*(?:export\s+)?(?:const|let|var)\s+([a-zA-Z0-9_$]+)\s*=\s*(?:async\s*)?\(/) ??
      raw.match(
        /^\s*(?:public|private|protected)\s+(?:static\s+)?(?:synchronized\s+)?[\w<>\[\]]+\s+([a-zA-Z0-9_$]+)\s*\(/
      ) ??
      raw.match(/^\s*(?:async\s+)?([a-zA-Z0-9_$]+)\s*\(/);

    if (
      !pendingSig &&
      sigStart &&
      !["if", "for", "while", "switch", "catch", "try", "return", "new", "await"].includes(
        sigStart[1]
      ) &&
      !raw.trim().endsWith(";")
    ) {
      const pOpens = (sanitized.match(/\(/g) ?? []).length;
      const pCloses = (sanitized.match(/\)/g) ?? []).length;
      pendingSig = {
        name: sigStart[1],
        startLine: i + 1,
        sigLines: [raw],
        parenDepth: pOpens - pCloses,
        seenOpenParen: pOpens > 0,
      };
    } else if (pendingSig) {
      pendingSig.sigLines.push(raw);
      const pOpens = (sanitized.match(/\(/g) ?? []).length;
      const pCloses = (sanitized.match(/\)/g) ?? []).length;
      pendingSig.parenDepth += pOpens - pCloses;
      if (pOpens > 0) pendingSig.seenOpenParen = true;
    }

    // If a pending function signature reaches its opening body brace, push onto stack
    if (pendingSig && pendingSig.seenOpenParen && pendingSig.parenDepth <= 0 && opens > 0) {
      // Ignore TS object literal type annotations or pure call lines ending with ";"
      const fullSig = pendingSig.sigLines.join(" ");
      const paramsMatch = fullSig.match(/\(([\s\S]*?)\)\s*(?::\s*[\s\S]*?)?(?:=>)?\s*\{/);
      if (paramsMatch) {
        stack.push({
          name: pendingSig.name,
          paramsText: paramsMatch[1],
          startLine: pendingSig.startLine,
          bodyStartLine: i + 1,
          startDepth: depth + 1,
        });
      }
      pendingSig = null;
    } else if (pendingSig && i - pendingSig.startLine > 12) {
      pendingSig = null;
    } else if (pendingSig && /;\s*$/.test(raw.trim()) && pendingSig.parenDepth <= 0) {
      pendingSig = null;
    }

    depth += opens - closes;

    while (stack.length > 0 && depth < stack[stack.length - 1].startDepth) {
      const finished = stack.pop()!;
      blocks.push({
        name: finished.name,
        paramsText: finished.paramsText,
        startLine: finished.startLine,
        bodyStartLine: finished.bodyStartLine,
        endLine: i + 1,
        bodyText: lines.slice(finished.bodyStartLine - 1, i + 1).join("\n"),
      });
    }
  }

  while (stack.length > 0) {
    const unfinished = stack.pop()!;
    blocks.push({
      name: unfinished.name,
      paramsText: unfinished.paramsText,
      startLine: unfinished.startLine,
      bodyStartLine: unfinished.bodyStartLine,
      endLine: lines.length,
      bodyText: lines.slice(unfinished.bodyStartLine - 1).join("\n"),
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
    containing.sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine));
    return { name: containing[0].name, bodyText: containing[0].bodyText };
  }
  const start = Math.max(0, lineNum - 6);
  const end = Math.min(lines.length, lineNum + 5);
  return { name: "<module>", bodyText: lines.slice(start, end).join("\n") };
}

function collectMapSetLockNames(code: string): Set<string> {
  const mapVars = new Set<string>();
  for (const m of code.matchAll(/\b(?:const|let|var)\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*=\s*new\s+(?:Map|Set)\b/g)) {
    mapVars.add(m[1]);
  }
  const lockVars = new Set<string>();
  for (const name of mapVars) {
    if (LOCK_NAME_RX.test(name)) {
      lockVars.add(name);
      continue;
    }
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const hasGuard = new RegExp(`\\b${esc}\\.(?:get|has)\\s*\\(`).test(code);
    const hasSet = new RegExp(`\\b${esc}\\.(?:set|add)\\s*\\(`).test(code);
    const hasDelete = new RegExp(`\\b${esc}\\.delete\\s*\\(`).test(code);
    if (hasGuard && hasSet && hasDelete) {
      lockVars.add(name);
    }
  }
  return lockVars;
}

function extractBalancedCallArgs(lines: string[], startLineIdx: number, openCol: number): string {
  let depth = 0;
  let started = false;
  let out = "";
  const limit = Math.min(lines.length, startLineIdx + 10);

  for (let i = startLineIdx; i < limit; i++) {
    const text = i === startLineIdx ? lines[i].slice(openCol) : "\n" + lines[i];
    for (let c = 0; c < text.length; c++) {
      const ch = text[c];
      if (ch === "(") {
        depth++;
        if (!started) {
          started = true;
          continue;
        }
      } else if (ch === ")") {
        depth--;
        if (started && depth === 0) {
          return out;
        }
      }
      if (started) out += ch;
    }
  }
  return out;
}

/**
 * Shared structural & security detector used by both Edge (Workers) and Node (CLI)
 * so both runtimes catch Map/Set locks, custom caches, retry loops, SQL injection,
 * and missing authorization identically.
 */
export function detectStructuralSignals(
  code: string,
  language: "typescript" | "javascript" | "java" | "yaml",
  filePath: string,
  parserName: "edge-heuristic" | "tree-sitter" = "edge-heuristic",
  startSeq = 1
): ExtractedSignal[] {
  if (language === "yaml" || language === "java") return [];

  const signals: ExtractedSignal[] = [];
  const lines = code.split(/\r?\n/);
  const blocks = scanFunctionBlocks(lines);
  const lockVars = collectMapSetLockNames(code);
  let seq = startSeq;

  // 1. Line-level detectors: Map/Set locks, custom cache writes, retry loops, SQL injection
  const reportedLockVarsInFn = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    const scope = getEnclosingScope(blocks, lines, lineNum);

    // 1a. Process-local Map/Set locks used for mutual exclusion
    for (const lockName of lockVars) {
      const esc = lockName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const setRx = new RegExp(`\\b${esc}\\.(?:set|add)\\s*\\(`);
      const dedupeKey = `${scope.name}::${lockName}`;
      if (setRx.test(line) && !reportedLockVarsInFn.has(dedupeKey)) {
        reportedLockVarsInFn.add(dedupeKey);
        signals.push({
          id: `sig-${seq++}`,
          kind: "LOCAL_LOCK",
          parser: parserName,
          language,
          filePath,
          line: lineNum,
          endLine: lineNum,
          symbol: scope.name,
          snippet: line.trim(),
          metadata: {
            lockType: `in-memory Map/Set lock (${lockName})`,
            scope: "process-local",
          },
        });
      }
    }

    // 1b. Custom-named cache writes (permissionCache.set, tokenStore.set, redis.setex, etc.)
    const cacheMatch = line.match(CACHE_OBJ_RX);
    if (cacheMatch) {
      const objName = cacheMatch[1];
      const methodName = cacheMatch[2];
      if (!lockVars.has(objName)) {
        const openIdx = line.indexOf("(", cacheMatch.index ?? 0);
        const argsText = openIdx >= 0 ? extractBalancedCallArgs(lines, i, openIdx) : line;
        const ttlInfo = extractTtlInfo(argsText, `${scope.bodyText}\n${code}`, methodName);
        const fnHasAuth = AUTH_TOKEN_RX.test(scope.bodyText);
        const fnPublicOnly = PUBLIC_PROFILE_RX.test(scope.bodyText);
        signals.push({
          id: `sig-${seq++}`,
          kind: "CACHE_WRITE",
          parser: parserName,
          language,
          filePath,
          line: lineNum,
          endLine: lineNum,
          symbol: scope.name,
          snippet: line.trim(),
          metadata: {
            callee: `${objName}.${methodName}`,
            ttlSeconds: ttlInfo.ttlSeconds,
            ttlSource: ttlInfo.ttlSource,
            enclosingFunction: scope.name,
            cachesAuthFields: fnHasAuth && !fnPublicOnly,
            publicProfileOnly: fnPublicOnly,
          },
        });
      }
    }

    // 1c. Hand-written retry loops around payment / external calls
    const retryLoopMatch = line.match(
      /\bfor\s*\([^;]*\b(attempt|retry|retries|tryCount|tries)\b[^;]*;\s*[^;]*?(<=?)\s*(\d+)/i
    );
    if (retryLoopMatch) {
      const op = retryLoopMatch[2];
      const bound = Number(retryLoopMatch[3]);
      const maxRetries = op === "<=" ? bound + 1 : bound;
      const loopWindow = lines.slice(i, Math.min(lines.length, i + 14)).join("\n");
      const hasTryCatch = /\btry\s*\{/.test(loopWindow) && /\bcatch\b/.test(loopWindow);
      const callMatch = loopWindow.match(
        /\b([a-zA-Z0-9_$]+\.(?:charge|pay|debit|refund|capture|transfer)|fetch|axios\.post|http\.post)\s*\(/i
      );
      if (hasTryCatch && callMatch) {
        const urlMatch = loopWindow.match(/["'`](https?:\/\/[^"'`]+|\/v\d+\/[^"'`]+)["'`]/);
        signals.push({
          id: `sig-${seq++}`,
          kind: "AUTO_RETRY",
          parser: parserName,
          language,
          filePath,
          line: lineNum,
          endLine: Math.min(lines.length, lineNum + 8),
          symbol: scope.name,
          snippet: line.trim(),
          metadata: {
            targetUrl: urlMatch ? urlMatch[1] : callMatch[1],
            maxRetries,
            pattern: "manual-retry-loop",
          },
        });
      }
    }

    // 1d. SQL Injection via string concatenation or template interpolation
    const sqlCallMatch = line.match(/\.(?:query|execute|raw|unsafe)(?:<[^>]*>)?\s*\(/i);
    if (sqlCallMatch) {
      const openIdx = line.indexOf("(", sqlCallMatch.index ?? 0);
      const argsText = openIdx >= 0 ? extractBalancedCallArgs(lines, i, openIdx) : line;
      const hasSqlKeyword = /\b(?:SELECT|INSERT|UPDATE|DELETE|DROP|ALTER|WHERE)\b/i.test(argsText);
      const hasConcatOrInterp =
        /["'][\s\S]*?(?:SELECT|INSERT|UPDATE|DELETE|WHERE)[\s\S]*?["']\s*\+/i.test(argsText) ||
        /\+\s*["'][\s\S]*?(?:SELECT|INSERT|UPDATE|DELETE|WHERE)/i.test(argsText) ||
        /`[\s\S]*?(?:SELECT|INSERT|UPDATE|DELETE|WHERE)[\s\S]*?\$\{[^}]+\}[\s\S]*?`/i.test(
          argsText
        );
      if (hasSqlKeyword && hasConcatOrInterp) {
        signals.push({
          id: `sig-${seq++}`,
          kind: "SQL_INJECTION",
          parser: parserName,
          language,
          filePath,
          line: lineNum,
          endLine: lineNum,
          symbol: scope.name,
          snippet: argsText.trim().slice(0, 180),
          metadata: {
            sink: sqlCallMatch[0].trim(),
          },
        });
      }
    }
  }

  // 2. Function-level Missing Authorization / Unused User Parameter detector
  for (const blk of blocks) {
    if (!SENSITIVE_FN_RX.test(`${blk.name} ${blk.paramsText}`)) continue;

    const paramNames = blk.paramsText
      .split(",")
      .map((p) => p.trim().split(/[:=]/)[0]?.trim() ?? "")
      .filter(Boolean);

    const authParam = paramNames.find((p) =>
      /^_?(?:currentUser|user|authUser|actor|session)$/i.test(p)
    );
    if (!authParam) continue;

    // Exclude the opening signature line(s) from the body check
    const bodyOnly = blk.bodyText
      .split(/\r?\n/)
      .slice(Math.max(1, blk.bodyStartLine - blk.startLine + 1))
      .join("\n");
    const escParam = authParam.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const usedInBody = new RegExp(`\\b${escParam}\\b`).test(bodyOnly);
    const hasAuthzCheck = AUTHZ_CHECK_RX.test(bodyOnly);

    if (!usedInBody || (authParam.startsWith("_") && !hasAuthzCheck)) {
      signals.push({
        id: `sig-${seq++}`,
        kind: "MISSING_AUTHZ",
        parser: parserName,
        language,
        filePath,
        line: blk.startLine,
        endLine: blk.startLine,
        symbol: blk.name,
        snippet: `function ${blk.name}(${blk.paramsText.replace(/\s+/g, " ").trim()})`,
        metadata: {
          unusedAuthParam: authParam,
          reason: !usedInBody
            ? `User/auth parameter \`${authParam}\` is never checked in \`${blk.name}()\`.`
            : `Auth parameter \`${authParam}\` is prefixed with \`_\` and no ownership/role check was found in \`${blk.name}()\`.`,
        },
      });
    }
  }

  return signals;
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

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    const scope = getEnclosingScope(blocks, lines, lineNum);

    if (language === "typescript" || language === "javascript") {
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

  // Merge shared structural detectors (Map/Set locks, custom caches, retry loops, SQLi, missing authz)
  const structural = detectStructuralSignals(code, language, filePath, "edge-heuristic", seq);
  const seen = new Set(signals.map((s) => `${s.kind}:${s.line}`));
  for (const s of structural) {
    const key = `${s.kind}:${s.line}`;
    if (!seen.has(key)) {
      seen.add(key);
      signals.push(s);
    }
  }

  return signals;
}
