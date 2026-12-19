import fs from "node:fs";
import path from "node:path";
import type { TruthGraphStore } from "./db.js";
import { parseCodeSignals } from "./parser.js";

/**
 * Ensures only the core deterministic invariant rules exist in the SQLite store.
 * Zero fake services, zero fake PRs, zero mock facts.
 */
export function ensureCoreInvariants(store: TruthGraphStore): void {
  const existing = new Set(store.getInvariants().map((i) => i.code));
  const now = new Date().toISOString();

  if (!existing.has("INV-02")) {
    store.upsertInvariant({
      id: "inv-02",
      code: "INV-02",
      name: "Cross-Replica Atomicity",
      description:
        "Services running with service_replicas > 1 MUST NOT use process-local or JVM-local locks (synchronized, ReentrantLock, in-memory Mutex) for state mutation.",
      severity: "CRITICAL",
      category: "CONCURRENCY",
      origin: "CORE",
      active: true,
      ruleSpec: {
        signalKind: "LOCAL_LOCK",
        requiresPredicate: "service_replicas",
        condition: "replicas > 1",
      },
      createdAt: now,
      falsePositiveCount: 0,
    });
  }

  if (!existing.has("INV-04")) {
    store.upsertInvariant({
      id: "inv-04",
      code: "INV-04",
      name: "Auth Consistency & Immediate Revocation",
      description:
        "Endpoints or functions handling auth_critical fields MUST NOT be cached with a positive TTL unless an explicit, verified revocation invalidation path exists.",
      severity: "CRITICAL",
      category: "AUTH_CONSISTENCY",
      origin: "CORE",
      active: true,
      ruleSpec: {
        signalKind: "CACHE_WRITE",
        requiresPredicate: "field_class",
        forbiddenClass: "auth_critical",
      },
      createdAt: now,
      falsePositiveCount: 0,
    });
  }

  if (!existing.has("INV-07")) {
    store.upsertInvariant({
      id: "inv-07",
      code: "INV-07",
      name: "Payment Retry Idempotency",
      description:
        "Automatic retries around payment/charge endpoints are forbidden unless the target endpoint is verified idempotent in the System Truth Graph.",
      severity: "HIGH",
      category: "IDEMPOTENCY",
      origin: "CORE",
      active: true,
      ruleSpec: {
        signalKind: "AUTO_RETRY",
        requiresPredicate: "endpoint_idempotent",
      },
      createdAt: now,
      falsePositiveCount: 0,
    });
  }

  if (!existing.has("SEC-SQLI")) {
    store.upsertInvariant({
      id: "sec-sqli",
      code: "SEC-SQLI",
      name: "SQL Injection via Dynamic Query Construction",
      description:
        "Database queries MUST use parameterized placeholders instead of string concatenation or template interpolation.",
      severity: "CRITICAL",
      category: "CUSTOM",
      origin: "CORE",
      active: true,
      ruleSpec: { signalKind: "SQL_INJECTION" },
      createdAt: now,
      falsePositiveCount: 0,
    });
  }

  if (!existing.has("SEC-AUTHZ")) {
    store.upsertInvariant({
      id: "sec-authz",
      code: "SEC-AUTHZ",
      name: "Missing Authorization / Access Control",
      description:
        "Functions accessing or mutating sensitive resources with a user/actor parameter MUST enforce ownership or role checks.",
      severity: "HIGH",
      category: "AUTH_CONSISTENCY",
      origin: "CORE",
      active: true,
      ruleSpec: { signalKind: "MISSING_AUTHZ" },
      createdAt: now,
      falsePositiveCount: 0,
    });
  }
}

export interface RepoScanSummary {
  repoRoot: string;
  scannedFiles: number;
  entitiesUpserted: number;
  factsUpserted: number;
  codeownersFound: number;
}

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "build",
  "coverage",
  ".turbo",
]);

const MAX_WALK_DEPTH = 12;
const MAX_WALK_FILES = 5000;
const MAX_SCAN_FILE_BYTES = 1_048_576; // 1 MB

function walkFiles(dir: string, out: string[] = [], depth = 0): string[] {
  if (depth > MAX_WALK_DEPTH || out.length >= MAX_WALK_FILES || !fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (out.length >= MAX_WALK_FILES) break;
    if (entry.isSymbolicLink() || IGNORED_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out, depth + 1);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function readBoundedFile(filePath: string): string | null {
  try {
    const st = fs.lstatSync(filePath);
    if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_SCAN_FILE_BYTES) {
      return null;
    }
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

export function parseCodeownersFile(content: string): Array<{ pattern: string; owners: string[] }> {
  const rules: Array<{ pattern: string; owners: string[] }> = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line.split(/\s+/);
    if (parts.length >= 2) {
      rules.push({ pattern: parts[0], owners: parts.slice(1) });
    }
  }
  return rules;
}

export function matchCodeowner(
  filePath: string,
  rules: Array<{ pattern: string; owners: string[] }>
): string | undefined {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\//, "");
  let matched: string | undefined;
  for (const rule of rules) {
    const pat = rule.pattern.replace(/^\//, "");
    if (pat === "*" || normalized.startsWith(pat.replace(/\*.*$/, ""))) {
      matched = rule.owners[0];
    }
  }
  return matched;
}

/**
 * C1 + C2 Real Repository Ingestion:
 * Scans a real git repository for K8s/Compose YAML replicas, CODEOWNERS, and ADRs/READMEs,
 * populating the SQLite System Truth Graph with real source-linked facts.
 */
export async function ingestRepository(
  store: TruthGraphStore,
  repoRoot: string
): Promise<RepoScanSummary> {
  ensureCoreInvariants(store);

  const absRoot = path.resolve(repoRoot);
  const files = walkFiles(absRoot);
  const now = new Date().toISOString();
  let entitiesUpserted = 0;
  let factsUpserted = 0;
  let codeownersFound = 0;

  // 1. Parse CODEOWNERS if present
  const codeownersCandidates = [
    path.join(absRoot, ".github", "CODEOWNERS"),
    path.join(absRoot, "CODEOWNERS"),
    path.join(absRoot, "docs", "CODEOWNERS"),
  ];
  let defaultOwner = "@codeowners";
  for (const coPath of codeownersCandidates) {
    const text = readBoundedFile(coPath);
    if (text !== null) {
      const rules = parseCodeownersFile(text);
      codeownersFound += rules.length;
      if (rules.length > 0) {
        defaultOwner = rules[0].owners[0];
      }
      store.upsertEntity({
        id: "doc:CODEOWNERS",
        name: "CODEOWNERS",
        type: "document",
        description: `Repository ownership rules (${rules.length} patterns)`,
        ownerHandle: defaultOwner,
        metadata: { rules },
        createdAt: now,
      });
      entitiesUpserted++;
      break;
    }
  }

  // 2. Scan YAML files (Kubernetes Deployments / docker-compose) using Tree-sitter YAML
  for (const fullPath of files) {
    const rel = path.relative(absRoot, fullPath).replace(/\\/g, "/");
    const lower = rel.toLowerCase();

    if (lower.endsWith(".yaml") || lower.endsWith(".yml")) {
      const content = readBoundedFile(fullPath);
      if (content === null) continue;
      const signals = await parseCodeSignals(content, "yaml", rel);
      const nameMatch = content.match(/^\s*name:\s*([a-zA-Z0-9._-]+)/m);
      const serviceName = nameMatch ? nameMatch[1] : path.basename(rel, path.extname(rel));
      const entityId = `svc:${serviceName}`;

      for (const sig of signals) {
        if (sig.kind === "REPLICA_CONFIG") {
          const replicas = String(sig.metadata.replicas);
          store.upsertEntity({
            id: entityId,
            name: serviceName,
            type: "service",
            description: `Service discovered from ${rel}`,
            ownerHandle: defaultOwner,
            createdAt: now,
          });
          entitiesUpserted++;

          const existing = store.resolveTruth(entityId, "service_replicas");
          const newFactId = `fact-replicas-${serviceName}-${Date.now()}-${factsUpserted}`;
          const newFact = {
            id: newFactId,
            entityId,
            predicate: "service_replicas",
            value: replicas,
            status: "ACTIVE" as const,
            confidence: 1.0,
            sourceType: "K8S_YAML" as const,
            sourceRef: `${rel}#L${sig.line}`,
            sourceLabel: rel,
            timestamp: now,
            notes: `Extracted replicas=${replicas} via Tree-sitter YAML AST.`,
          };

          if (existing.active && existing.active.value !== replicas) {
            store.supersedeFact(existing.active.id, newFact);
          } else if (!existing.active) {
            store.upsertFact(newFact);
          }
          factsUpserted++;
        }
      }
    }

    // 3. Scan ADRs / Markdown docs for grounded architectural classifications
    if (lower.endsWith(".md") && (lower.includes("adr") || lower.endsWith("readme.md"))) {
      const content = readBoundedFile(fullPath);
      if (content === null) continue;
      const endpointMatches = content.matchAll(
        /(GET|POST|PUT|DELETE|PATCH)\s+(\/[a-zA-Z0-9/_:-]+)/g
      );
      for (const m of endpointMatches) {
        const method = m[1];
        const route = m[2];
        const epId = `ep:${method}:${route}`;
        const contextWindow = content.slice(
          Math.max(0, (m.index ?? 0) - 200),
          Math.min(content.length, (m.index ?? 0) + 300)
        );

        const isAuthCritical = /auth_critical|role_permissions|immediate\s+revocation|permissions/i.test(
          contextWindow
        );
        const isIdempotentFalse = /not\s+idempotent|non-idempotent/i.test(contextWindow);
        const isIdempotentTrue = /\bidempotent\b/i.test(contextWindow) && !isIdempotentFalse;

        if (isAuthCritical || isIdempotentFalse || isIdempotentTrue) {
          store.upsertEntity({
            id: epId,
            name: `${method} ${route}`,
            type: "endpoint",
            description: `Endpoint grounded from ${rel}`,
            ownerHandle: defaultOwner,
            createdAt: now,
          });
          entitiesUpserted++;

          if (isAuthCritical) {
            store.upsertFact({
              id: `fact-doc-auth-${epId}`,
              entityId: epId,
              predicate: "field_class",
              value: "auth_critical",
              status: "ACTIVE",
              confidence: 0.92,
              sourceType: lower.includes("adr") ? "ADR" : "README",
              sourceRef: rel,
              sourceLabel: rel,
              timestamp: now,
              notes: `Grounded auth_critical classification from ${rel}.`,
            });
            factsUpserted++;
          }

          if (isIdempotentFalse || isIdempotentTrue) {
            store.upsertFact({
              id: `fact-doc-idemp-${epId}`,
              entityId: epId,
              predicate: "endpoint_idempotent",
              value: isIdempotentTrue ? "true" : "false",
              status: "ACTIVE",
              confidence: 0.92,
              sourceType: lower.includes("adr") ? "ADR" : "README",
              sourceRef: rel,
              sourceLabel: rel,
              timestamp: now,
              notes: `Grounded idempotency contract from ${rel}.`,
            });
            factsUpserted++;
          }
        }
      }
    }
  }

  return {
    repoRoot: absRoot,
    scannedFiles: files.length,
    entitiesUpserted,
    factsUpserted,
    codeownersFound,
  };
}
