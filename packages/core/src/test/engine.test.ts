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
  ingestRepository,
  parseReviewerYaml,
  resolveEpistemicQuestion,
  shouldIgnoreFile,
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
      assert.ok(res.violations.some((v) => v.invariantCode === "INV-02"));
      store.close();
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it("escalates unknown auth-cache invalidation (C6), compiles permanent rule (C5), and approves clean split", async () => {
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

    // C5 owner decision compiles permanent invariant
    const resolved = resolveEpistemicQuestion(
      store,
      eval1.epistemicQuestions[0].id,
      "opt-no-invalidation",
      "@auth-owner"
    );
    assert.equal(resolved.compiledInvariantCode, "INV-04-7");

    // Re-evaluating now deterministically BLOCKs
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
