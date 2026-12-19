import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  TruthGraphStore,
  annotatePatchWithLineNumbers,
  chunkDiffFiles,
  ensureCoreInvariants,
  evaluatePullRequest,
  evaluatePullRequestWithAdapter,
  extractTtlInfo,
  ingestRepository,
  parseCodeSignals,
  parseCodeSignalsEdge,
  parseReviewerYaml,
  resolveEpistemicQuestion,
  sanitizeGitHubMarkdown,
  shouldIgnoreFile,
  validateAiBaseUrl,
} from "../index.js";

describe("InvariantGate Real Repo Ingestion & Engine (C1-C7)", () => {
  it("ingests real K8s YAML + CODEOWNERS and blocks Java synchronized lock on multi-replica service", async () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "ig-repo-"));
    try {
      fs.mkdirSync(path.join(tmpRepo, "k8s"), { recursive: true });
      fs.mkdirSync(path.join(tmpRepo, ".github"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpRepo, ".github", "CODEOWNERS"),
        "* @platform-lead\nservices/inventory/ @commerce-owner\n"
      );
      fs.writeFileSync(
        path.join(tmpRepo, "k8s", "inventory-svc.yaml"),
        `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: inventory-svc\nspec:\n  replicas: 12\n`
      );

      const store = new TruthGraphStore(":memory:");
      const scan = await ingestRepository(store, tmpRepo);
      assert.ok(scan.factsUpserted >= 1);
      assert.equal(scan.codeownersFound, 2);

      const res = await evaluatePullRequest(store, {
        prNumber: 12,
        title: "Guard reserveStock with synchronized",
        author: "@dev",
        description: "Local lock fix",
        serviceId: "svc:inventory-svc",
        filePath: "services/inventory/InventoryService.java",
        language: "java",
        diffCode: `public class InventoryService {
  public synchronized void reserveStock(String sku, int qty) {
    decrement(sku, qty);
  }
}`,
      });

      assert.equal(res.verdict, "BLOCK");
      assert.equal(res.deterministicVerdict, "BLOCK");
      assert.equal(res.reviewRecommendation, "REQUEST_CHANGES");
      assert.ok(res.violations.some((v) => v.invariantCode === "INV-02"));
      store.close();
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it("escalates unknown auth-cache invalidation (C6), compiles permanent rule (C5), and blocks on re-run", async () => {
    const store = new TruthGraphStore(":memory:");
    ensureCoreInvariants(store);

    const authCacheCode = `export async function getAccountSummary(userId: string) {
  const role_permissions = await db.queryRoles(userId);
  await redis.setex("acct:" + userId, 300, JSON.stringify({ role_permissions }));
  return role_permissions;
}`;

    const eval1 = await evaluatePullRequest(store, {
      prNumber: 7,
      title: "Cache account summary",
      author: "@dev",
      description: "Add Redis cache",
      serviceId: "svc:account-api",
      endpointId: "ep:GET:/account/summary",
      filePath: "src/account.ts",
      language: "typescript",
      diffCode: authCacheCode,
    });

    assert.equal(eval1.verdict, "NEEDS_OWNER_VERIFICATION");
    assert.equal(eval1.epistemicQuestions.length, 1);

    const resolved = await resolveEpistemicQuestion(
      store,
      eval1.epistemicQuestions[0].id,
      "opt-no-invalidation",
      "@auth-owner"
    );
    assert.equal(resolved.compiledInvariantCode, "INV-04-7");

    const eval2 = await evaluatePullRequest(store, {
      prNumber: 7,
      title: "Cache account summary",
      author: "@dev",
      description: "Add Redis cache",
      serviceId: "svc:account-api",
      endpointId: "ep:GET:/account/summary",
      filePath: "src/account.ts",
      language: "typescript",
      diffCode: authCacheCode,
    });
    assert.equal(eval2.verdict, "BLOCK");

    store.close();
  });

  it("parses .reviewer.yml rules, ignores lockfiles, and annotates/chunks unified diffs", () => {
    const cfg = parseReviewerYaml(`
ai:
  base_url: https://openrouter.ai/api/v1
  model: openai/gpt-4o-mini
ignore:
  - generated/**
custom_rules:
  - "Never use console.log"
system_invariants:
  - id: INV-99
    severity: CRITICAL
    rule: "inventory-svc runs 12 replicas — no local locks"
`);
    assert.equal(cfg.ai?.baseUrl, "https://openrouter.ai/api/v1");
    assert.equal(cfg.customRules[0], "Never use console.log");
    assert.equal(cfg.systemInvariants[0].id, "INV-99");
    assert.equal(shouldIgnoreFile("package-lock.json", cfg.ignore), true);
    assert.equal(shouldIgnoreFile("generated/schema.ts", cfg.ignore), true);
    assert.equal(shouldIgnoreFile("src/payments.ts", cfg.ignore), false);

    const { annotated, validLines } = annotatePatchWithLineNumbers(
      `@@ -10,2 +10,4 @@\n const a = 1;\n+console.log(a);\n+return a;`
    );
    assert.ok(annotated.includes("L11: +console.log(a);"));
    assert.ok(validLines.has(11));

    const chunks = chunkDiffFiles(
      [
        { filename: "a.ts", patch: "@@ -1,1 +1,2 @@\n+const x = 1;" },
        { filename: "b.ts", patch: "@@ -1,1 +1,2 @@\n+const y = 2;" },
      ],
      40
    );
    assert.equal(chunks.length, 2);
  });
});

describe("InvariantGate v0.2 Adversarial Regression & Parity Suite", () => {
  const lockCode = `public class Worker {
  public synchronized void run() {
    mutate();
  }
}`;

  const retryCode = `export async function charge(orderId: string) {
  return retryWithBackoff(() => post("/v2/charge", { orderId }), { maxRetries: 3 });
}`;

  it("handles LOCAL_LOCK for 12 replicas (BLOCK), 1 replica (APPROVE), and unknown (NEEDS_OWNER_VERIFICATION)", async () => {
    const store = new TruthGraphStore(":memory:");
    ensureCoreInvariants(store);

    // Unknown replica count -> escalate
    const unknownRes = await evaluatePullRequest(store, {
      prNumber: 101,
      title: "Lock unknown svc",
      author: "@dev",
      description: "",
      serviceId: "svc:unknown-svc",
      filePath: "src/Worker.java",
      language: "java",
      diffCode: lockCode,
    });
    assert.equal(unknownRes.verdict, "NEEDS_OWNER_VERIFICATION");

    // 1 replica -> APPROVE
    store.upsertEntity({
      id: "svc:singleton-svc",
      name: "singleton-svc",
      type: "service",
      description: "Single replica",
      createdAt: new Date().toISOString(),
    });
    store.upsertFact({
      id: "fact-single-1",
      entityId: "svc:singleton-svc",
      predicate: "service_replicas",
      value: "1",
      status: "ACTIVE",
      confidence: 1,
      sourceType: "K8S_YAML",
      sourceRef: "k8s/singleton.yaml#L5",
      sourceLabel: "singleton.yaml",
      timestamp: new Date().toISOString(),
    });
    const singleRes = await evaluatePullRequest(store, {
      prNumber: 102,
      title: "Lock single svc",
      author: "@dev",
      description: "",
      serviceId: "svc:singleton-svc",
      filePath: "src/Worker.java",
      language: "java",
      diffCode: lockCode,
    });
    assert.equal(singleRes.verdict, "APPROVE");

    // 12 replicas -> BLOCK
    store.upsertEntity({
      id: "svc:multi-svc",
      name: "multi-svc",
      type: "service",
      description: "12 replicas",
      createdAt: new Date().toISOString(),
    });
    store.upsertFact({
      id: "fact-multi-12",
      entityId: "svc:multi-svc",
      predicate: "service_replicas",
      value: "12",
      status: "ACTIVE",
      confidence: 1,
      sourceType: "K8S_YAML",
      sourceRef: "k8s/multi.yaml#L5",
      sourceLabel: "multi.yaml",
      timestamp: new Date().toISOString(),
    });
    const multiRes = await evaluatePullRequest(store, {
      prNumber: 103,
      title: "Lock multi svc",
      author: "@dev",
      description: "",
      serviceId: "svc:multi-svc",
      filePath: "src/Worker.java",
      language: "java",
      diffCode: lockCode,
    });
    assert.equal(multiRes.verdict, "BLOCK");

    store.close();
  });

  it("handles AUTO_RETRY for non-idempotent (BLOCK) and unknown idempotency (NEEDS_OWNER_VERIFICATION)", async () => {
    const store = new TruthGraphStore(":memory:");
    ensureCoreInvariants(store);

    const unknownRes = await evaluatePullRequest(store, {
      prNumber: 201,
      title: "Retry unknown endpoint",
      author: "@dev",
      description: "",
      serviceId: "svc:pay",
      endpointId: "ep:POST:/v2/charge",
      filePath: "src/pay.ts",
      language: "typescript",
      diffCode: retryCode,
    });
    assert.equal(unknownRes.verdict, "NEEDS_OWNER_VERIFICATION");

    await resolveEpistemicQuestion(
      store,
      unknownRes.epistemicQuestions[0].id,
      "opt-not-idempotent",
      "@payments-lead"
    );

    const blockedRes = await evaluatePullRequest(store, {
      prNumber: 201,
      title: "Retry non-idempotent endpoint",
      author: "@dev",
      description: "",
      serviceId: "svc:pay",
      endpointId: "ep:POST:/v2/charge",
      filePath: "src/pay.ts",
      language: "typescript",
      diffCode: retryCode,
    });
    assert.equal(blockedRes.verdict, "BLOCK");
    assert.ok(blockedRes.violations.some((v) => v.invariantCode === "INV-07"));

    store.close();
  });

  it("detects conflicting ACTIVE facts (1 vs 12 replicas) and escalates instead of guessing", async () => {
    const store = new TruthGraphStore(":memory:");
    ensureCoreInvariants(store);
    store.upsertEntity({
      id: "svc:conflict-svc",
      name: "conflict-svc",
      type: "service",
      description: "Conflicting replicas",
      createdAt: new Date().toISOString(),
    });
    store.upsertFact({
      id: "fact-c-1",
      entityId: "svc:conflict-svc",
      predicate: "service_replicas",
      value: "1",
      status: "ACTIVE",
      confidence: 1,
      sourceType: "README",
      sourceRef: "README.md",
      sourceLabel: "README (old)",
      timestamp: "2026-01-01T00:00:00Z",
    });
    store.upsertFact({
      id: "fact-c-12",
      entityId: "svc:conflict-svc",
      predicate: "service_replicas",
      value: "12",
      status: "ACTIVE",
      confidence: 1,
      sourceType: "K8S_YAML",
      sourceRef: "k8s/deploy.yaml#L6",
      sourceLabel: "k8s/deploy.yaml",
      timestamp: "2026-06-01T00:00:00Z",
    });

    const truth = store.resolveTruth("svc:conflict-svc", "service_replicas");
    assert.equal(truth.hasConflict, true);
    assert.equal(truth.active, undefined);
    assert.equal(truth.conflictingActive.length, 2);

    const res = await evaluatePullRequest(store, {
      prNumber: 301,
      title: "Add local lock on conflicting svc",
      author: "@dev",
      description: "",
      serviceId: "svc:conflict-svc",
      filePath: "src/Worker.java",
      language: "java",
      diffCode: lockCode,
    });
    assert.equal(res.verdict, "NEEDS_OWNER_VERIFICATION");
    assert.ok(res.epistemicQuestions[0].unknownFactId.startsWith("conflict::"));

    // Resolve conflict in favor of 12 replicas -> supersedes both old facts
    await resolveEpistemicQuestion(
      store,
      res.epistemicQuestions[0].id,
      "opt-conflict-12",
      "@sre-owner"
    );

    const resolvedTruth = store.resolveTruth("svc:conflict-svc", "service_replicas");
    assert.equal(resolvedTruth.hasConflict, false);
    assert.equal(resolvedTruth.active?.value, "12");
    assert.equal(resolvedTruth.superseded.length, 2);

    const afterRes = await evaluatePullRequest(store, {
      prNumber: 301,
      title: "Add local lock on conflicting svc",
      author: "@dev",
      description: "",
      serviceId: "svc:conflict-svc",
      filePath: "src/Worker.java",
      language: "java",
      diffCode: lockCode,
    });
    assert.equal(afterRes.verdict, "BLOCK");

    store.close();
  });

  it("isolates function scope so auth in one function does not leak to a public cache in the same file", async () => {
    const mixedCode = `export async function readPermissions(userId: string) {
  const role_permissions = await db.queryRoles(userId);
  return role_permissions;
}

export async function cacheCatalog(sku: string, item: object) {
  await redis.setex("catalog:" + sku, 300, JSON.stringify(item));
}`;

    for (const [label, parser] of [
      ["tree-sitter", parseCodeSignals],
      ["edge-heuristic", parseCodeSignalsEdge],
    ] as const) {
      const signals = await parser(mixedCode, "typescript", "src/mixed.ts");
      const cacheSig = signals.find((s) => s.kind === "CACHE_WRITE");
      assert.ok(cacheSig, `${label} should detect cache write`);
      assert.equal(cacheSig.symbol, "cacheCatalog", `${label} enclosing symbol`);
      assert.equal(
        cacheSig.metadata.cachesAuthFields,
        false,
        `${label} must not leak auth context from readPermissions to cacheCatalog`
      );
      if (label === "edge-heuristic") {
        assert.equal(cacheSig.parser, "edge-heuristic");
      } else {
        assert.equal(cacheSig.parser, "tree-sitter");
      }
    }
  });

  it("does not invent a 300s default TTL when TTL is unknown and escalates via C6", async () => {
    const unknownTtlCode = `export async function cacheSession(userId: string, dynamicTtl: number) {
  const role_permissions = await db.getRoles(userId);
  await redis.setex("acct:" + userId, dynamicTtl, JSON.stringify(role_permissions));
}`;

    const edgeSigs = parseCodeSignalsEdge(unknownTtlCode, "typescript", "src/session.ts");
    assert.equal(edgeSigs[0].metadata.ttlSeconds, null);
    assert.equal(edgeSigs[0].metadata.ttlSource, "UNKNOWN");

    const ttlConst = extractTtlInfo('"k", CACHE_TTL, payload', "const CACHE_TTL = 120;");
    assert.equal(ttlConst.ttlSeconds, 120);
    assert.equal(ttlConst.ttlSource, "CONSTANT");

    const store = new TruthGraphStore(":memory:");
    ensureCoreInvariants(store);
    const res = await evaluatePullRequestWithAdapter(
      store,
      parseCodeSignalsEdge,
      {
        prNumber: 401,
        title: "Cache with dynamic TTL",
        author: "@dev",
        description: "",
        serviceId: "svc:session",
        filePath: "src/session.ts",
        language: "typescript",
        diffCode: unknownTtlCode,
      }
    );
    assert.equal(res.verdict, "NEEDS_OWNER_VERIFICATION");
    assert.ok(res.proofChain.some((p) => p.title.includes("UNKNOWN_CACHE_TTL")));
    store.close();
  });

  it("maintains 100% evaluator verdict parity between CLI (tree-sitter) and Web (edge-heuristic)", async () => {
    const cases = [
      {
        prNumber: 501,
        title: "Unknown local lock",
        author: "@dev",
        description: "",
        serviceId: "svc:parity-lock",
        filePath: "src/Parity.java",
        language: "java" as const,
        diffCode: lockCode,
      },
      {
        prNumber: 502,
        title: "Unknown retry",
        author: "@dev",
        description: "",
        serviceId: "svc:parity-pay",
        endpointId: "ep:POST:/v2/charge",
        filePath: "src/pay.ts",
        language: "typescript" as const,
        diffCode: retryCode,
      },
      {
        prNumber: 503,
        title: "Auth cache with unknown TTL",
        author: "@dev",
        description: "",
        serviceId: "svc:parity-auth",
        filePath: "src/auth.ts",
        language: "typescript" as const,
        diffCode: `export async function cacheAuth(u: string, t: number) { const role_permissions = 1; await redis.setex(u, t, role_permissions); }`,
      },
    ];

    for (const pr of cases) {
      const cliStore = new TruthGraphStore(":memory:");
      const webStore = new TruthGraphStore(":memory:");
      ensureCoreInvariants(cliStore);
      ensureCoreInvariants(webStore);

      const cliRes = await evaluatePullRequestWithAdapter(cliStore, parseCodeSignals, pr);
      const webRes = await evaluatePullRequestWithAdapter(webStore, parseCodeSignalsEdge, pr);

      assert.equal(
        webRes.verdict,
        cliRes.verdict,
        `Parity mismatch on PR #${pr.prNumber}: cli=${cliRes.verdict}, web=${webRes.verdict}`
      );
      cliStore.close();
      webStore.close();
    }
  });

  it("validates AI base URLs against SSRF and sanitizes GitHub markdown", () => {
    assert.equal(validateAiBaseUrl("https://api.openai.com/v1").ok, true);
    assert.equal(validateAiBaseUrl("http://api.openai.com/v1").ok, false);
    assert.equal(validateAiBaseUrl("https://127.0.0.1/v1").ok, false);
    assert.equal(validateAiBaseUrl("https://169.254.169.254/latest").ok, false);
    assert.equal(validateAiBaseUrl("https://user:pass@api.openai.com/v1").ok, false);

    const clean = sanitizeGitHubMarkdown('Hello @everyone <script>alert(1)</script>');
    assert.equal(clean.includes("<script"), false);
    assert.ok(clean.includes("`@everyone`"));
  });

  it("catches all 5 real-world bugs from PR #1 fixture on both tree-sitter and edge-heuristic", async () => {
    const pr1Fixture = `type User = { id: string; role: string };
type Invoice = { id: string; ownerId: string; amountCents: number };
type PaymentResult = { transactionId: string };

const accountLocks = new Map<string, boolean>();

export async function transferBalance(
  accountId: string,
  amountCents: number,
  debit: (amount: number) => Promise<void>,
): Promise<void> {
  if (accountLocks.get(accountId)) {
    throw new Error("Account is busy");
  }

  accountLocks.set(accountId, true);
  try {
    await debit(amountCents);
  } finally {
    accountLocks.delete(accountId);
  }
}

const permissionCache = new Map<string, { value: string[]; expiresAt: number }>();

export async function getLivePermissions(user: User): Promise<string[]> {
  const cached = permissionCache.get(user.id);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const permissions = user.role === "admin" ? ["read", "write", "delete"] : ["read"];
  permissionCache.set(user.id, {
    value: permissions,
    expiresAt: Date.now() + 5 * 60 * 1000,
  });
  return permissions;
}

export async function createInvoicePayment(
  invoice: Invoice,
  currentUser: User,
): Promise<PaymentResult> {
  const rows = await database.query<Invoice>(
    "SELECT * FROM invoices WHERE id = '" + invoice.id + "'",
  );
  const selectedInvoice = rows[0] ?? invoice;

  if (selectedInvoice.amountCents <= 0) {
    throw new Error("Invalid amount");
  }

  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await paymentGateway.charge(selectedInvoice.amountCents);
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError;
}

export async function readInvoice(
  invoiceId: string,
  _currentUser: User,
  load: (id: string) => Promise<Invoice>,
): Promise<Invoice> {
  return load(invoiceId);
}`;

    for (const [label, parser] of [
      ["tree-sitter", parseCodeSignals],
      ["edge-heuristic", parseCodeSignalsEdge],
    ] as const) {
      const store = new TruthGraphStore(":memory:");
      ensureCoreInvariants(store);

      const res = await evaluatePullRequestWithAdapter(store, parser, {
        prNumber: 1,
        title: "[TEST ONLY] Add intentional bug fixtures for InvariantGate",
        author: "@notgamermx",
        description: "Regression fixture",
        serviceId: "svc:InvariantGate",
        filePath: "test-fixtures/intentional-bugs.ts",
        language: "typescript",
        diffCode: pr1Fixture,
      });

      assert.equal(res.verdict, "BLOCK", `${label} must BLOCK PR #1 fixture`);
      assert.equal(res.deterministicVerdict, "BLOCK", `${label} deterministicVerdict`);
      assert.ok(
        res.signals.some((s) => s.kind === "LOCAL_LOCK" && s.symbol === "transferBalance"),
        `${label} should detect Map-based LOCAL_LOCK in transferBalance`
      );
      const cacheSig = res.signals.find(
        (s) => s.kind === "CACHE_WRITE" && s.symbol === "getLivePermissions"
      );
      assert.ok(cacheSig, `${label} should detect permissionCache CACHE_WRITE`);
      assert.equal(cacheSig.metadata.ttlSeconds, 300, `${label} should parse 5 * 60 * 1000 ms -> 300s`);
      assert.equal(cacheSig.metadata.cachesAuthFields, true, `${label} should detect auth fields`);
      const retrySig = res.signals.find(
        (s) => s.kind === "AUTO_RETRY" && s.symbol === "createInvoicePayment"
      );
      assert.ok(retrySig, `${label} should detect manual retry loop AUTO_RETRY`);
      assert.equal(retrySig.metadata.maxRetries, 3, `${label} should extract maxRetries=3`);
      assert.ok(
        res.violations.some((v) => v.invariantCode === "SEC-SQLI"),
        `${label} should flag SEC-SQLI violation`
      );
      assert.ok(
        res.violations.some((v) => v.invariantCode === "SEC-AUTHZ"),
        `${label} should flag SEC-AUTHZ violation`
      );
      assert.ok(
        res.epistemicQuestions.some((q) => q.predicate === "service_replicas"),
        `${label} should escalate unknown service_replicas`
      );
      assert.ok(
        res.epistemicQuestions.some((q) => q.predicate === "redis_invalidation_on_revoke"),
        `${label} should escalate unknown redis_invalidation_on_revoke`
      );
      assert.ok(
        res.epistemicQuestions.some((q) => q.predicate === "endpoint_idempotent"),
        `${label} should escalate unknown endpoint_idempotent`
      );

      store.close();
    }
  });
});
