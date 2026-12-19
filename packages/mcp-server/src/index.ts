#!/usr/bin/env node
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  TruthGraphStore,
  ensureCoreInvariants,
  evaluatePullRequest,
  ingestRepository,
  resolveEpistemicQuestion,
} from "@invariantgate/core";

const store = new TruthGraphStore();
ensureCoreInvariants(store);

const server = new McpServer({
  name: "invariantgate",
  version: "0.1.0",
});

// C7 Resource: Canonical System Truth Graph
server.resource(
  "truth-graph",
  "invariantgate://truth-graph",
  {
    description:
      "Live canonical System Truth Graph (entities, active/superseded/unknown facts, SUPERSEDES edges, invariants, and pending C6 questions).",
    mimeType: "application/json",
  },
  async () => ({
    contents: [
      {
        uri: "invariantgate://truth-graph",
        mimeType: "application/json",
        text: JSON.stringify(store.getSnapshot(), null, 2),
      },
    ],
  })
);

// C7 Resource: Active & Learned Invariants
server.resource(
  "invariants",
  "invariantgate://invariants",
  {
    description: "All active deterministic and owner-learned invariants enforced by InvariantGate.",
    mimeType: "application/json",
  },
  async () => ({
    contents: [
      {
        uri: "invariantgate://invariants",
        mimeType: "application/json",
        text: JSON.stringify(store.getInvariants(true), null, 2),
      },
    ],
  })
);

// C1/C2 Tool: Scan a real local repository into the System Truth Graph
server.tool(
  "scan_repository",
  "Scan a local git repository's K8s/Compose YAML, CODEOWNERS, and ADRs into the SQLite System Truth Graph (C1+C2).",
  {
    repoRoot: z.string().describe("Absolute path to the repository root"),
  },
  async ({ repoRoot }) => {
    const resolved = path.resolve(repoRoot);
    if (process.env.INVARIANTGATE_ALLOW_ANY_ROOT !== "1") {
      const allowedRoot = path.resolve(process.env.INVARIANTGATE_ALLOWED_ROOT ?? process.cwd());
      const rel = path.relative(allowedRoot, resolved);
      if (rel.startsWith("..") || path.isAbsolute(rel)) {
        throw new Error(
          `Access denied: repoRoot must reside within ${allowedRoot} (set INVARIANTGATE_ALLOWED_ROOT to configure).`
        );
      }
    }
    const summary = await ingestRepository(store, resolved);
    return {
      content: [{ type: "text", text: JSON.stringify(summary, null, 2) }],
    };
  }
);

// C2 Tool: Query active vs. superseded truth for an entity
server.tool(
  "query_system_truth",
  "Query active, unknown, and explicitly superseded facts for a service or endpoint in the System Truth Graph (C2).",
  {
    entityId: z
      .string()
      .describe("Entity ID such as 'ep:GET:/account/summary', 'svc:inventory-svc', or 'svc:admin-portal'"),
    predicate: z.string().optional().describe("Optional predicate filter such as 'field_class' or 'service_replicas'"),
  },
  async ({ entityId, predicate }) => {
    const entity = store.getEntity(entityId);
    const facts = store.getFacts({ entityId, predicate });
    const payload = {
      entity: entity ?? null,
      activeFacts: facts.filter((f) => f.status === "ACTIVE"),
      unknownFacts: facts.filter((f) => f.status === "UNKNOWN"),
      supersededFacts: facts.filter((f) => f.status === "SUPERSEDED"),
    };
    return {
      content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    };
  }
);

// C1-C6 Tool: Check a PR code diff against the live System Truth Graph
server.tool(
  "check_pr_diff",
  "Run InvariantGate's Tree-sitter AST + deterministic invariant engine + epistemic gate over a PR diff (C1-C6).",
  {
    prNumber: z.number().int().default(999),
    title: z.string(),
    serviceId: z.string().describe("e.g. 'svc:account-api' or 'svc:inventory-svc'"),
    endpointId: z.string().optional().describe("e.g. 'ep:GET:/account/summary' or 'ep:POST:/v2/charge'"),
    filePath: z.string(),
    language: z.enum(["typescript", "javascript", "java", "yaml"]),
    diffCode: z.string(),
  },
  async (args) => {
    const result = await evaluatePullRequest(store, {
      prNumber: args.prNumber,
      title: args.title,
      author: "mcp-agent",
      description: "Evaluated via MCP check_pr_diff",
      serviceId: args.serviceId,
      endpointId: args.endpointId,
      filePath: args.filePath,
      language: args.language,
      testsPassingSummary: "Local tests passed",
      diffCode: args.diffCode,
    });
    return {
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
    };
  }
);

// C6 Tool: List open epistemic questions
server.tool(
  "get_pending_questions",
  "List open C6 epistemic verification questions awaiting CODEOWNERS answers.",
  {},
  async () => {
    const open = store.getEpistemicQuestions("OPEN");
    return {
      content: [{ type: "text", text: JSON.stringify(open, null, 2) }],
    };
  }
);

// C5 Tool: Resolve an epistemic question and compile permanent invariant
server.tool(
  "resolve_epistemic_question",
  "Record a CODEOWNERS answer to an open C6 epistemic question, updating the System Truth Graph and compiling any permanent invariant (C5).",
  {
    questionId: z.string(),
    optionId: z.string(),
    actor: z.string().optional(),
  },
  async ({ questionId, optionId, actor }) => {
    const resolved = await resolveEpistemicQuestion(store, questionId, optionId, actor);
    return {
      content: [{ type: "text", text: JSON.stringify(resolved, null, 2) }],
    };
  }
);

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("InvariantGate MCP server error:", err);
  process.exit(1);
});
