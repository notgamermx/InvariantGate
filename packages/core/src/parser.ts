import path from "node:path";
import { createRequire } from "node:module";
import Parser from "web-tree-sitter";
import { detectStructuralSignals, extractTtlInfo } from "./edgeParser.js";
import type { ExtractedSignal } from "./types.js";

const require = createRequire(import.meta.url);

type SupportedLanguage = "typescript" | "javascript" | "java" | "yaml";

let initPromise: Promise<void> | null = null;
const languageCache = new Map<SupportedLanguage, Parser.Language>();

async function ensureTreeSitterInit(): Promise<void> {
  if (!initPromise) {
    initPromise = Parser.init();
  }
  await initPromise;
}

async function loadLanguage(lang: SupportedLanguage): Promise<Parser.Language> {
  const cached = languageCache.get(lang);
  if (cached) return cached;

  await ensureTreeSitterInit();
  const wasmsPkgPath = require.resolve("tree-sitter-wasms/package.json");
  const wasmDir = path.join(path.dirname(wasmsPkgPath), "out");
  const wasmFileMap: Record<SupportedLanguage, string> = {
    typescript: "tree-sitter-typescript.wasm",
    javascript: "tree-sitter-javascript.wasm",
    java: "tree-sitter-java.wasm",
    yaml: "tree-sitter-yaml.wasm",
  };
  const wasmPath = path.join(wasmDir, wasmFileMap[lang]);
  const loaded = await Parser.Language.load(wasmPath);
  languageCache.set(lang, loaded);
  return loaded;
}

function findEnclosingFunctionName(node: Parser.SyntaxNode): { name: string; bodyText: string } {
  let curr: Parser.SyntaxNode | null = node.parent;
  while (curr) {
    if (
      curr.type === "function_declaration" ||
      curr.type === "method_declaration" ||
      curr.type === "method_definition"
    ) {
      const nameNode = curr.childForFieldName("name");
      return {
        name: nameNode ? nameNode.text : "<anonymous>",
        bodyText: curr.text,
      };
    }
    if (curr.type === "variable_declarator") {
      const nameNode = curr.childForFieldName("name");
      if (nameNode) {
        return { name: nameNode.text, bodyText: curr.text };
      }
    }
    curr = curr.parent;
  }
  return { name: "<module>", bodyText: "" };
}

function walkNode(node: Parser.SyntaxNode, visitor: (n: Parser.SyntaxNode) => void): void {
  visitor(node);
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    if (child) walkNode(child, visitor);
  }
}

/**
 * C1: Real Tree-sitter AST extraction over TypeScript, JavaScript, Java, and YAML diffs.
 */
export async function parseCodeSignals(
  code: string,
  language: SupportedLanguage,
  filePath: string
): Promise<ExtractedSignal[]> {
  const signals: ExtractedSignal[] = [];
  let seq = 1;

  if (language === "yaml") {
    const lines = code.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const match = lines[i].match(/^\s*replicas\s*:\s*(\d+)\s*(?:#.*)?$/);
      if (match) {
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
          metadata: { replicas: Number(match[1]) },
        });
      }
    }
    return signals;
  }

  const lang = await loadLanguage(language);
  const parser = new Parser();
  parser.setLanguage(lang);
  const tree = parser.parse(code);

  if (language === "typescript" || language === "javascript") {
    walkNode(tree.rootNode, (node) => {
      if (node.type === "call_expression") {
        const fnNode = node.childForFieldName("function");
        const argsNode = node.childForFieldName("arguments");
        const fnText = fnNode?.text ?? "";
        const argsText = argsNode?.text ?? "";

        // 1. Detect Redis / Cache writes: redis.setex(key, ttl, payload) or customCache.set(...)
        if (/(?:^|[a-zA-Z0-9_$]*)(?:redis|cache|memo|store)\.(?:setex|set|psetex|put)\b/i.test(fnText)) {
          const enclosing = findEnclosingFunctionName(node);
          const ttlInfo = extractTtlInfo(argsText, `${enclosing.bodyText}\n${code}`, fnText);
          const keyMentionsPublicProfile = /public_profile/i.test(enclosing.bodyText);
          const cachesAuthFields =
            /role_permissions|permissions|auth_critical|org_scopes|acl/i.test(enclosing.bodyText) &&
            !keyMentionsPublicProfile;

          signals.push({
            id: `sig-${seq++}`,
            kind: "CACHE_WRITE",
            parser: "tree-sitter",
            language,
            filePath,
            line: node.startPosition.row + 1,
            endLine: node.endPosition.row + 1,
            symbol: enclosing.name,
            snippet: node.text,
            metadata: {
              callee: fnText,
              ttlSeconds: ttlInfo.ttlSeconds,
              ttlSource: ttlInfo.ttlSource,
              enclosingFunction: enclosing.name,
              cachesAuthFields,
              publicProfileOnly: keyMentionsPublicProfile,
            },
          });
        }

        // 2. Detect Automatic Retries: retryWithBackoff, pRetry, axiosRetry, retry(...)
        if (/\b(retryWithBackoff|pRetry|axiosRetry|withRetry|retry)\b/i.test(fnText)) {
          const enclosing = findEnclosingFunctionName(node);
          const urlMatch = argsText.match(/["'`](https?:\/\/[^"'`]+|\/v\d+\/[^"'`]+)["'`]/);
          const maxRetriesMatch = argsText.match(/maxRetries\s*:\s*(\d+)|retries\s*:\s*(\d+)/i);
          const maxRetries = maxRetriesMatch
            ? Number(maxRetriesMatch[1] ?? maxRetriesMatch[2])
            : 3;

          signals.push({
            id: `sig-${seq++}`,
            kind: "AUTO_RETRY",
            parser: "tree-sitter",
            language,
            filePath,
            line: node.startPosition.row + 1,
            endLine: node.endPosition.row + 1,
            symbol: enclosing.name,
            snippet: node.text.split("\n")[0] + " ...",
            metadata: {
              callee: fnText,
              targetUrl: urlMatch ? urlMatch[1] : "unknown",
              maxRetries,
            },
          });
        }
      }

      // 3. Detect local in-memory Mutex / Lock in TS/JS
      if (node.type === "new_expression") {
        const ctor = node.childForFieldName("constructor")?.text ?? "";
        if (/\b(Mutex|Semaphore|LocalLock|AsyncLock)\b/.test(ctor)) {
          const enclosing = findEnclosingFunctionName(node);
          signals.push({
            id: `sig-${seq++}`,
            kind: "LOCAL_LOCK",
            parser: "tree-sitter",
            language,
            filePath,
            line: node.startPosition.row + 1,
            endLine: node.endPosition.row + 1,
            symbol: enclosing.name,
            snippet: node.text,
            metadata: {
              lockType: ctor,
              scope: "process-local",
            },
          });
        }
      }
    });
  } else if (language === "java") {
    walkNode(tree.rootNode, (node) => {
      // Detect Java `synchronized` method modifier
      if (node.type === "method_declaration") {
        const modifiers = node.children.find((c) => c.type === "modifiers");
        if (modifiers && /\bsynchronized\b/.test(modifiers.text)) {
          const nameNode = node.childForFieldName("name");
          signals.push({
            id: `sig-${seq++}`,
            kind: "LOCAL_LOCK",
            parser: "tree-sitter",
            language,
            filePath,
            line: node.startPosition.row + 1,
            endLine: node.endPosition.row + 1,
            symbol: nameNode ? `${nameNode.text}()` : "<method>",
            snippet: node.text.split("\n")[0].trim(),
            metadata: {
              lockType: "JVM synchronized method",
              scope: "jvm-local",
            },
          });
        }
      }

      // Detect Java `synchronized (this) { ... }` block
      if (node.type === "synchronized_statement") {
        const enclosing = findEnclosingFunctionName(node);
        signals.push({
          id: `sig-${seq++}`,
          kind: "LOCAL_LOCK",
          parser: "tree-sitter",
          language,
          filePath,
          line: node.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          symbol: `${enclosing.name}()`,
          snippet: node.text.split("\n")[0].trim(),
          metadata: {
            lockType: "JVM synchronized block",
            scope: "jvm-local",
          },
        });
      }

      // Detect Java ReentrantLock
      if (node.type === "object_creation_expression" && /ReentrantLock/.test(node.text)) {
        const enclosing = findEnclosingFunctionName(node);
        signals.push({
          id: `sig-${seq++}`,
          kind: "LOCAL_LOCK",
          parser: "tree-sitter",
          language,
          filePath,
          line: node.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          symbol: `${enclosing.name}()`,
          snippet: node.text,
          metadata: {
            lockType: "java.util.concurrent.locks.ReentrantLock",
            scope: "jvm-local",
          },
        });
      }
    });
  } else if (language === "yaml") {
    walkNode(tree.rootNode, (node) => {
      if (node.type === "block_mapping_pair") {
        const keyNode = node.childForFieldName("key");
        const valNode = node.childForFieldName("value");
        if (keyNode?.text.trim() === "replicas" && valNode) {
          const replicas = Number(valNode.text.trim());
          if (!Number.isNaN(replicas)) {
            signals.push({
              id: `sig-${seq++}`,
              kind: "REPLICA_CONFIG",
              parser: "tree-sitter",
              language,
              filePath,
              line: node.startPosition.row + 1,
              endLine: node.endPosition.row + 1,
              symbol: "spec.replicas",
              snippet: node.text.trim(),
              metadata: { replicas },
            });
          }
        }
      }
    });
  }

  tree.delete();
  parser.delete();

  // Supplement Tree-sitter AST with shared structural/security detectors (Map locks, retry loops, SQLi, missing authz)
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

/**
 * C1 Text Grounder: extracts typed, source-linked facts from messy Slack threads, ADRs, or PR notes.
 */
export function groundMessyNotes(
  notes: Array<{
    sourceType: "SLACK" | "ADR" | "README";
    sourceRef: string;
    sourceLabel: string;
    text: string;
  }>
): ExtractedSignal[] {
  const signals: ExtractedSignal[] = [];
  let idx = 1;

  for (const note of notes) {
    if (/auth_critical|role_permissions|immediate.*revocation|access permissions/i.test(note.text)) {
      signals.push({
        id: `txt-${idx++}`,
        kind: "FIELD_CLASSIFICATION",
        parser: "text-grounder",
        language: "natural-language",
        filePath: note.sourceRef,
        line: 1,
        endLine: 1,
        symbol: note.sourceLabel,
        snippet: note.text,
        metadata: {
          fieldClass: "auth_critical",
          sourceType: note.sourceType,
          sourceRef: note.sourceRef,
        },
      });
    }

    const replicaMatch = note.text.match(/(\d+)\s+replicas?/i);
    if (replicaMatch) {
      signals.push({
        id: `txt-${idx++}`,
        kind: "REPLICA_CONFIG",
        parser: "text-grounder",
        language: "natural-language",
        filePath: note.sourceRef,
        line: 1,
        endLine: 1,
        symbol: note.sourceLabel,
        snippet: note.text,
        metadata: {
          replicas: Number(replicaMatch[1]),
          sourceType: note.sourceType,
          sourceRef: note.sourceRef,
        },
      });
    }
  }

  return signals;
}
