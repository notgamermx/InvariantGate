import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  DecisionLogEntry,
  Entity,
  EpistemicQuestion,
  EvaluationResult,
  Fact,
  GraphEdge,
  InvariantRule,
  TruthGraphSnapshot,
} from "./types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function resolveDefaultDbPath(): string {
  if (process.env.INVARIANTGATE_DB_PATH) {
    return path.resolve(process.env.INVARIANTGATE_DB_PATH);
  }
  // packages/core/dist -> repo root is ../../..
  const candidateRoot = path.resolve(__dirname, "../../..");
  const dataDir = path.join(candidateRoot, "data");
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  return path.join(dataDir, "invariantgate.db");
}

export class TruthGraphStore {
  private db: DatabaseSync;
  public readonly dbPath: string;

  constructor(dbPath?: string) {
    this.dbPath = dbPath ?? resolveDefaultDbPath();
    if (this.dbPath !== ":memory:") {
      const dir = path.dirname(this.dbPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
    this.db = new DatabaseSync(this.dbPath);
    if (this.dbPath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS entities (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        description TEXT NOT NULL,
        owner_handle TEXT,
        metadata_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS facts (
        id TEXT PRIMARY KEY,
        entity_id TEXT NOT NULL,
        predicate TEXT NOT NULL,
        value TEXT NOT NULL,
        status TEXT NOT NULL,
        confidence REAL NOT NULL,
        source_type TEXT NOT NULL,
        source_ref TEXT NOT NULL,
        source_label TEXT NOT NULL,
        commit_hash TEXT,
        timestamp TEXT NOT NULL,
        superseded_by_fact_id TEXT,
        notes TEXT,
        FOREIGN KEY (entity_id) REFERENCES entities(id)
      );

      CREATE TABLE IF NOT EXISTS edges (
        id TEXT PRIMARY KEY,
        from_id TEXT NOT NULL,
        to_id TEXT NOT NULL,
        relation TEXT NOT NULL,
        label TEXT,
        timestamp TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS invariants (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        severity TEXT NOT NULL,
        category TEXT NOT NULL,
        origin TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        target_entity_id TEXT,
        rule_spec_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        learned_from TEXT,
        false_positive_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS epistemic_questions (
        id TEXT PRIMARY KEY,
        pr_number INTEGER NOT NULL,
        invariant_code TEXT NOT NULL,
        unknown_fact_id TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        predicate TEXT NOT NULL,
        owner_handle TEXT NOT NULL,
        owner_team TEXT NOT NULL,
        question TEXT NOT NULL,
        context_summary TEXT NOT NULL,
        options_json TEXT NOT NULL,
        status TEXT NOT NULL,
        resolved_option_id TEXT,
        resolved_by TEXT,
        resolved_at TEXT
      );

      CREATE TABLE IF NOT EXISTS evaluations (
        id TEXT PRIMARY KEY,
        pr_number INTEGER NOT NULL,
        pr_title TEXT NOT NULL,
        verdict TEXT NOT NULL,
        result_json TEXT NOT NULL,
        evaluated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS decisions (
        id TEXT PRIMARY KEY,
        pr_number INTEGER NOT NULL,
        decision_type TEXT NOT NULL,
        actor TEXT NOT NULL,
        summary TEXT NOT NULL,
        fact_id TEXT,
        invariant_code TEXT,
        timestamp TEXT NOT NULL
      );
    `);
  }

  public clearAll(): void {
    this.db.exec(`
      DELETE FROM decisions;
      DELETE FROM evaluations;
      DELETE FROM epistemic_questions;
      DELETE FROM invariants;
      DELETE FROM edges;
      DELETE FROM facts;
      DELETE FROM entities;
    `);
  }

  public isEmpty(): boolean {
    const row = this.db.prepare("SELECT COUNT(*) as cnt FROM entities").get() as { cnt: number };
    return row.cnt === 0;
  }

  public upsertEntity(entity: Entity): void {
    this.db
      .prepare(`
        INSERT INTO entities (id, name, type, description, owner_handle, metadata_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          type = excluded.type,
          description = excluded.description,
          owner_handle = excluded.owner_handle,
          metadata_json = excluded.metadata_json
      `)
      .run(
        entity.id,
        entity.name,
        entity.type,
        entity.description,
        entity.ownerHandle ?? null,
        entity.metadata ? JSON.stringify(entity.metadata) : null,
        entity.createdAt
      );
  }

  public getEntities(): Entity[] {
    const rows = this.db.prepare("SELECT * FROM entities ORDER BY type, name").all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      type: r.type as Entity["type"],
      description: String(r.description),
      ownerHandle: r.owner_handle ? String(r.owner_handle) : undefined,
      metadata: r.metadata_json ? JSON.parse(String(r.metadata_json)) : undefined,
      createdAt: String(r.created_at),
    }));
  }

  public getEntity(id: string): Entity | undefined {
    const r = this.db.prepare("SELECT * FROM entities WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!r) return undefined;
    return {
      id: String(r.id),
      name: String(r.name),
      type: r.type as Entity["type"],
      description: String(r.description),
      ownerHandle: r.owner_handle ? String(r.owner_handle) : undefined,
      metadata: r.metadata_json ? JSON.parse(String(r.metadata_json)) : undefined,
      createdAt: String(r.created_at),
    };
  }

  public upsertFact(fact: Fact): void {
    this.db
      .prepare(`
        INSERT INTO facts (
          id, entity_id, predicate, value, status, confidence,
          source_type, source_ref, source_label, commit_hash,
          timestamp, superseded_by_fact_id, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          value = excluded.value,
          status = excluded.status,
          confidence = excluded.confidence,
          superseded_by_fact_id = excluded.superseded_by_fact_id,
          notes = excluded.notes
      `)
      .run(
        fact.id,
        fact.entityId,
        fact.predicate,
        fact.value,
        fact.status,
        fact.confidence,
        fact.sourceType,
        fact.sourceRef,
        fact.sourceLabel,
        fact.commitHash ?? null,
        fact.timestamp,
        fact.supersededByFactId ?? null,
        fact.notes ?? null
      );
  }

  public supersedeFact(oldFactId: string, newFact: Fact): void {
    this.upsertFact(newFact);
    this.db
      .prepare("UPDATE facts SET status = 'SUPERSEDED', superseded_by_fact_id = ? WHERE id = ?")
      .run(newFact.id, oldFactId);
    this.upsertEdge({
      id: `edge-supersedes-${newFact.id}-${oldFactId}`,
      fromId: newFact.id,
      toId: oldFactId,
      relation: "SUPERSEDES",
      label: "supersedes",
      timestamp: newFact.timestamp,
    });
  }

  public getFacts(filter?: { entityId?: string; predicate?: string; status?: Fact["status"] }): Fact[] {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (filter?.entityId) {
      clauses.push("entity_id = ?");
      params.push(filter.entityId);
    }
    if (filter?.predicate) {
      clauses.push("predicate = ?");
      params.push(filter.predicate);
    }
    if (filter?.status) {
      clauses.push("status = ?");
      params.push(filter.status);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(`SELECT * FROM facts ${where} ORDER BY timestamp DESC`)
      .all(...params) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      entityId: String(r.entity_id),
      predicate: String(r.predicate),
      value: String(r.value),
      status: r.status as Fact["status"],
      confidence: Number(r.confidence),
      sourceType: r.source_type as Fact["sourceType"],
      sourceRef: String(r.source_ref),
      sourceLabel: String(r.source_label),
      commitHash: r.commit_hash ? String(r.commit_hash) : undefined,
      timestamp: String(r.timestamp),
      supersededByFactId: r.superseded_by_fact_id ? String(r.superseded_by_fact_id) : undefined,
      notes: r.notes ? String(r.notes) : undefined,
    }));
  }

  /**
   * C2 Retrieval: Returns the single active (non-superseded) truth for an entity+predicate,
   * along with any superseded historical facts that were explicitly invalidated.
   */
  public resolveTruth(entityId: string, predicate: string): {
    active?: Fact;
    unknown?: Fact;
    superseded: Fact[];
  } {
    const all = this.getFacts({ entityId, predicate });
    const active = all.find((f) => f.status === "ACTIVE");
    const unknown = !active ? all.find((f) => f.status === "UNKNOWN") : undefined;
    const superseded = all.filter((f) => f.status === "SUPERSEDED");
    return { active, unknown, superseded };
  }

  public upsertEdge(edge: GraphEdge): void {
    this.db
      .prepare(`
        INSERT INTO edges (id, from_id, to_id, relation, label, timestamp)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          label = excluded.label,
          timestamp = excluded.timestamp
      `)
      .run(edge.id, edge.fromId, edge.toId, edge.relation, edge.label ?? null, edge.timestamp);
  }

  public getEdges(): GraphEdge[] {
    const rows = this.db.prepare("SELECT * FROM edges ORDER BY timestamp DESC").all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      fromId: String(r.from_id),
      toId: String(r.to_id),
      relation: r.relation as GraphEdge["relation"],
      label: r.label ? String(r.label) : undefined,
      timestamp: String(r.timestamp),
    }));
  }

  public upsertInvariant(rule: InvariantRule): void {
    this.db
      .prepare(`
        INSERT INTO invariants (
          id, code, name, description, severity, category, origin,
          active, target_entity_id, rule_spec_json, created_at, learned_from, false_positive_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(code) DO UPDATE SET
          name = excluded.name,
          description = excluded.description,
          severity = excluded.severity,
          active = excluded.active,
          target_entity_id = excluded.target_entity_id,
          rule_spec_json = excluded.rule_spec_json,
          learned_from = excluded.learned_from,
          false_positive_count = excluded.false_positive_count
      `)
      .run(
        rule.id,
        rule.code,
        rule.name,
        rule.description,
        rule.severity,
        rule.category,
        rule.origin,
        rule.active ? 1 : 0,
        rule.targetEntityId ?? null,
        JSON.stringify(rule.ruleSpec),
        rule.createdAt,
        rule.learnedFrom ?? null,
        rule.falsePositiveCount
      );
  }

  public getInvariants(onlyActive = false): InvariantRule[] {
    const sql = onlyActive
      ? "SELECT * FROM invariants WHERE active = 1 ORDER BY code"
      : "SELECT * FROM invariants ORDER BY code";
    const rows = this.db.prepare(sql).all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      code: String(r.code),
      name: String(r.name),
      description: String(r.description),
      severity: r.severity as InvariantRule["severity"],
      category: r.category as InvariantRule["category"],
      origin: r.origin as InvariantRule["origin"],
      active: Number(r.active) === 1,
      targetEntityId: r.target_entity_id ? String(r.target_entity_id) : undefined,
      ruleSpec: JSON.parse(String(r.rule_spec_json)),
      createdAt: String(r.created_at),
      learnedFrom: r.learned_from ? String(r.learned_from) : undefined,
      falsePositiveCount: Number(r.false_positive_count ?? 0),
    }));
  }

  public upsertEpistemicQuestion(q: EpistemicQuestion): void {
    this.db
      .prepare(`
        INSERT INTO epistemic_questions (
          id, pr_number, invariant_code, unknown_fact_id, entity_id, predicate,
          owner_handle, owner_team, question, context_summary, options_json,
          status, resolved_option_id, resolved_by, resolved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          resolved_option_id = excluded.resolved_option_id,
          resolved_by = excluded.resolved_by,
          resolved_at = excluded.resolved_at
      `)
      .run(
        q.id,
        q.prNumber,
        q.invariantCode,
        q.unknownFactId,
        q.entityId,
        q.predicate,
        q.ownerHandle,
        q.ownerTeam,
        q.question,
        q.contextSummary,
        JSON.stringify(q.options),
        q.status,
        q.resolvedOptionId ?? null,
        q.resolvedBy ?? null,
        q.resolvedAt ?? null
      );
  }

  public getEpistemicQuestions(status?: "OPEN" | "RESOLVED"): EpistemicQuestion[] {
    const sql = status
      ? "SELECT * FROM epistemic_questions WHERE status = ? ORDER BY pr_number"
      : "SELECT * FROM epistemic_questions ORDER BY pr_number";
    const rows = (status ? this.db.prepare(sql).all(status) : this.db.prepare(sql).all()) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      prNumber: Number(r.pr_number),
      invariantCode: String(r.invariant_code),
      unknownFactId: String(r.unknown_fact_id),
      entityId: String(r.entity_id),
      predicate: String(r.predicate),
      ownerHandle: String(r.owner_handle),
      ownerTeam: String(r.owner_team),
      question: String(r.question),
      contextSummary: String(r.context_summary),
      options: JSON.parse(String(r.options_json)),
      status: r.status as EpistemicQuestion["status"],
      resolvedOptionId: r.resolved_option_id ? String(r.resolved_option_id) : undefined,
      resolvedBy: r.resolved_by ? String(r.resolved_by) : undefined,
      resolvedAt: r.resolved_at ? String(r.resolved_at) : undefined,
    }));
  }

  public getEpistemicQuestion(id: string): EpistemicQuestion | undefined {
    return this.getEpistemicQuestions().find((q) => q.id === id);
  }

  public saveEvaluation(result: EvaluationResult): void {
    this.db
      .prepare(`
        INSERT INTO evaluations (id, pr_number, pr_title, verdict, result_json, evaluated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          verdict = excluded.verdict,
          result_json = excluded.result_json,
          evaluated_at = excluded.evaluated_at
      `)
      .run(
        result.id,
        result.prNumber,
        result.prTitle,
        result.verdict,
        JSON.stringify(result),
        result.evaluatedAt
      );
  }

  public getRecentEvaluations(limit = 20): EvaluationResult[] {
    const rows = this.db
      .prepare("SELECT result_json FROM evaluations ORDER BY evaluated_at DESC LIMIT ?")
      .all(limit) as { result_json: string }[];
    return rows.map((r) => JSON.parse(r.result_json) as EvaluationResult);
  }

  public addDecision(entry: DecisionLogEntry): void {
    this.db
      .prepare(`
        INSERT INTO decisions (id, pr_number, decision_type, actor, summary, fact_id, invariant_code, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        entry.id,
        entry.prNumber,
        entry.decisionType,
        entry.actor,
        entry.summary,
        entry.factId ?? null,
        entry.invariantCode ?? null,
        entry.timestamp
      );
  }

  public getDecisions(): DecisionLogEntry[] {
    const rows = this.db.prepare("SELECT * FROM decisions ORDER BY timestamp DESC").all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      prNumber: Number(r.pr_number),
      decisionType: r.decision_type as DecisionLogEntry["decisionType"],
      actor: String(r.actor),
      summary: String(r.summary),
      factId: r.fact_id ? String(r.fact_id) : undefined,
      invariantCode: r.invariant_code ? String(r.invariant_code) : undefined,
      timestamp: String(r.timestamp),
    }));
  }

  public recordFalsePositiveOverride(invariantCode: string, prNumber: number, actor: string, reason: string): void {
    this.db
      .prepare("UPDATE invariants SET false_positive_count = false_positive_count + 1 WHERE code = ?")
      .run(invariantCode);
    this.addDecision({
      id: `dec-override-${Date.now()}`,
      prNumber,
      decisionType: "FALSE_POSITIVE_OVERRIDE",
      actor,
      summary: `Override on ${invariantCode}: ${reason}`,
      invariantCode,
      timestamp: new Date().toISOString(),
    });
  }

  public getSnapshot(): TruthGraphSnapshot {
    return {
      entities: this.getEntities(),
      facts: this.getFacts(),
      edges: this.getEdges(),
      invariants: this.getInvariants(),
      openQuestions: this.getEpistemicQuestions("OPEN"),
      decisions: this.getDecisions(),
    };
  }

  public close(): void {
    this.db.close();
  }
}
