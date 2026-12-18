import {
  DEFAULT_REVIEWER_CONFIG,
  parseCodeSignalsEdge,
  type DecisionLogEntry,
  type Entity,
  type EpistemicQuestion,
  type EvaluationResult,
  type Fact,
  type GateVerdict,
  type GraphEdge,
  type InvariantRule,
  type InvariantViolation,
  type ProofStep,
  type PullRequestInput,
  type ReviewerConfig,
  type TruthGraphSnapshot,
} from "@invariantgate/core/edge";

let isolateSchemaReady = false;

export class D1TruthGraphStore {
  constructor(
    private readonly db: D1Database,
    private readonly scopeId: string
  ) {}

  public async ensureInitialized(): Promise<void> {
    if (isolateSchemaReady) return;
    await this.db.batch([
      this.db.prepare(`CREATE TABLE IF NOT EXISTS entities (
        id TEXT PRIMARY KEY, user_id TEXT, name TEXT NOT NULL, type TEXT NOT NULL,
        description TEXT NOT NULL, owner_handle TEXT, metadata_json TEXT, created_at TEXT NOT NULL
      )`),
      this.db.prepare(`CREATE TABLE IF NOT EXISTS facts (
        id TEXT PRIMARY KEY, user_id TEXT, entity_id TEXT NOT NULL, predicate TEXT NOT NULL, value TEXT NOT NULL,
        status TEXT NOT NULL, confidence REAL NOT NULL, source_type TEXT NOT NULL,
        source_ref TEXT NOT NULL, source_label TEXT NOT NULL, commit_hash TEXT,
        timestamp TEXT NOT NULL, superseded_by_fact_id TEXT, notes TEXT
      )`),
      this.db.prepare(`CREATE TABLE IF NOT EXISTS edges (
        id TEXT PRIMARY KEY, user_id TEXT, from_id TEXT NOT NULL, to_id TEXT NOT NULL,
        relation TEXT NOT NULL, label TEXT, timestamp TEXT NOT NULL
      )`),
      this.db.prepare(`CREATE TABLE IF NOT EXISTS invariants (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL DEFAULT '__core__', code TEXT NOT NULL, name TEXT NOT NULL,
        description TEXT NOT NULL, severity TEXT NOT NULL, category TEXT NOT NULL,
        origin TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, target_entity_id TEXT,
        rule_spec_json TEXT NOT NULL, created_at TEXT NOT NULL, learned_from TEXT,
        false_positive_count INTEGER NOT NULL DEFAULT 0,
        UNIQUE(user_id, code)
      )`),
      this.db.prepare(`CREATE TABLE IF NOT EXISTS epistemic_questions (
        id TEXT PRIMARY KEY, user_id TEXT, pr_number INTEGER NOT NULL, invariant_code TEXT NOT NULL,
        unknown_fact_id TEXT NOT NULL, entity_id TEXT NOT NULL, predicate TEXT NOT NULL,
        owner_handle TEXT NOT NULL, owner_team TEXT NOT NULL, question TEXT NOT NULL,
        context_summary TEXT NOT NULL, options_json TEXT NOT NULL, status TEXT NOT NULL,
        resolved_option_id TEXT, resolved_by TEXT, resolved_at TEXT
      )`),
      this.db.prepare(`CREATE TABLE IF NOT EXISTS evaluations (
        id TEXT PRIMARY KEY, user_id TEXT, pr_number INTEGER NOT NULL, pr_title TEXT NOT NULL,
        verdict TEXT NOT NULL, result_json TEXT NOT NULL, evaluated_at TEXT NOT NULL
      )`),
      this.db.prepare(`CREATE TABLE IF NOT EXISTS decisions (
        id TEXT PRIMARY KEY, user_id TEXT, pr_number INTEGER NOT NULL, decision_type TEXT NOT NULL,
        actor TEXT NOT NULL, summary TEXT NOT NULL, fact_id TEXT,
        invariant_code TEXT, timestamp TEXT NOT NULL
      )`),
      this.db.prepare(`CREATE TABLE IF NOT EXISTS reviewer_config (
        id TEXT PRIMARY KEY, user_id TEXT, config_json TEXT NOT NULL, updated_at TEXT NOT NULL
      )`),
    ]);
    await this.ensureCoreInvariants();
    isolateSchemaReady = true;
  }

  public async ensureCoreInvariants(): Promise<void> {
    const now = new Date().toISOString();
    const coreRules: InvariantRule[] = [
      {
        id: "core::inv-02",
        code: "INV-02",
        name: "Cross-Replica Atomicity",
        description:
          "Services running with service_replicas > 1 MUST NOT use process-local or JVM-local locks (synchronized, ReentrantLock, in-memory Mutex) for state mutation.",
        severity: "CRITICAL",
        category: "CONCURRENCY",
        origin: "CORE",
        active: true,
        ruleSpec: { signalKind: "LOCAL_LOCK", requiresPredicate: "service_replicas", condition: "replicas > 1" },
        createdAt: now,
        falsePositiveCount: 0,
      },
      {
        id: "core::inv-04",
        code: "INV-04",
        name: "Auth Consistency & Immediate Revocation",
        description:
          "Endpoints or functions handling auth_critical fields MUST NOT be cached with a positive TTL unless an explicit, verified revocation invalidation path exists.",
        severity: "CRITICAL",
        category: "AUTH_CONSISTENCY",
        origin: "CORE",
        active: true,
        ruleSpec: { signalKind: "CACHE_WRITE", requiresPredicate: "field_class", forbiddenClass: "auth_critical" },
        createdAt: now,
        falsePositiveCount: 0,
      },
      {
        id: "core::inv-07",
        code: "INV-07",
        name: "Payment Retry Idempotency",
        description:
          "Automatic retries around payment/charge endpoints are forbidden unless the target endpoint is verified idempotent in the System Truth Graph.",
        severity: "HIGH",
        category: "IDEMPOTENCY",
        origin: "CORE",
        active: true,
        ruleSpec: { signalKind: "AUTO_RETRY", requiresPredicate: "endpoint_idempotent" },
        createdAt: now,
        falsePositiveCount: 0,
      },
    ];

    await this.db.batch(
      coreRules.map((rule) =>
        this.db
          .prepare(`
            INSERT INTO invariants (
              id, user_id, code, name, description, severity, category, origin,
              active, target_entity_id, rule_spec_json, created_at, learned_from, false_positive_count
            ) VALUES (?, '__core__', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)
            ON CONFLICT(user_id, code) DO NOTHING
          `)
          .bind(
            rule.id,
            rule.code,
            rule.name,
            rule.description,
            rule.severity,
            rule.category,
            rule.origin,
            1,
            null,
            JSON.stringify(rule.ruleSpec),
            rule.createdAt
          )
      )
    );
  }

  /** Clears ONLY the current user's rows — never touches other users' data or global CORE defaults. */
  public async clearAll(): Promise<void> {
    await this.db.batch([
      this.db.prepare("DELETE FROM decisions WHERE user_id = ?").bind(this.scopeId),
      this.db.prepare("DELETE FROM evaluations WHERE user_id = ?").bind(this.scopeId),
      this.db.prepare("DELETE FROM epistemic_questions WHERE user_id = ?").bind(this.scopeId),
      this.db.prepare("DELETE FROM invariants WHERE user_id = ?").bind(this.scopeId),
      this.db.prepare("DELETE FROM edges WHERE user_id = ?").bind(this.scopeId),
      this.db.prepare("DELETE FROM facts WHERE user_id = ?").bind(this.scopeId),
      this.db.prepare("DELETE FROM entities WHERE user_id = ?").bind(this.scopeId),
    ]);
  }

  public async getReviewerConfig(): Promise<ReviewerConfig> {
    const row = await this.db
      .prepare("SELECT config_json FROM reviewer_config WHERE id = ?")
      .bind(`cfg:${this.scopeId}`)
      .first<{ config_json: string }>();
    if (!row) return { ...DEFAULT_REVIEWER_CONFIG };
    try {
      return JSON.parse(row.config_json) as ReviewerConfig;
    } catch {
      return { ...DEFAULT_REVIEWER_CONFIG };
    }
  }

  public async saveReviewerConfig(config: ReviewerConfig): Promise<void> {
    await this.db
      .prepare(`
        INSERT INTO reviewer_config (id, user_id, config_json, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at
      `)
      .bind(`cfg:${this.scopeId}`, this.scopeId, JSON.stringify(config), new Date().toISOString())
      .run();
  }

  private scopedKey(rawId: string): string {
    return `${this.scopeId}::${rawId}`;
  }

  public async upsertEntity(entity: Entity): Promise<void> {
    await this.db
      .prepare(`
        INSERT INTO entities (id, user_id, name, type, description, owner_handle, metadata_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name, type = excluded.type, description = excluded.description,
          owner_handle = excluded.owner_handle, metadata_json = excluded.metadata_json
      `)
      .bind(
        this.scopedKey(entity.id),
        this.scopeId,
        entity.name,
        entity.type,
        entity.description,
        entity.ownerHandle ?? null,
        entity.metadata ? JSON.stringify(entity.metadata) : null,
        entity.createdAt
      )
      .run();
  }

  private unscopeKey(key: string): string {
    const prefix = `${this.scopeId}::`;
    return key.startsWith(prefix) ? key.slice(prefix.length) : key;
  }

  public async getEntities(): Promise<Entity[]> {
    const { results } = await this.db
      .prepare("SELECT * FROM entities WHERE user_id = ? ORDER BY type, name")
      .bind(this.scopeId)
      .all<Record<string, unknown>>();
    return results.map((r) => ({
      id: this.unscopeKey(String(r.id)),
      name: String(r.name),
      type: r.type as Entity["type"],
      description: String(r.description),
      ownerHandle: r.owner_handle ? String(r.owner_handle) : undefined,
      metadata: r.metadata_json ? JSON.parse(String(r.metadata_json)) : undefined,
      createdAt: String(r.created_at),
    }));
  }

  public async getEntity(id: string): Promise<Entity | undefined> {
    const r = await this.db
      .prepare("SELECT * FROM entities WHERE id = ? AND user_id = ?")
      .bind(this.scopedKey(id), this.scopeId)
      .first<Record<string, unknown>>();
    if (!r) return undefined;
    return {
      id: this.unscopeKey(String(r.id)),
      name: String(r.name),
      type: r.type as Entity["type"],
      description: String(r.description),
      ownerHandle: r.owner_handle ? String(r.owner_handle) : undefined,
      metadata: r.metadata_json ? JSON.parse(String(r.metadata_json)) : undefined,
      createdAt: String(r.created_at),
    };
  }

  public async upsertFact(fact: Fact): Promise<void> {
    await this.db
      .prepare(`
        INSERT INTO facts (
          id, user_id, entity_id, predicate, value, status, confidence,
          source_type, source_ref, source_label, commit_hash,
          timestamp, superseded_by_fact_id, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          value = excluded.value, status = excluded.status, confidence = excluded.confidence,
          superseded_by_fact_id = excluded.superseded_by_fact_id, notes = excluded.notes
      `)
      .bind(
        this.scopedKey(fact.id),
        this.scopeId,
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
      )
      .run();
  }

  public async supersedeFact(oldFactId: string, newFact: Fact): Promise<void> {
    await this.upsertFact(newFact);
    await this.db
      .prepare("UPDATE facts SET status = 'SUPERSEDED', superseded_by_fact_id = ? WHERE id = ? AND user_id = ?")
      .bind(newFact.id, this.scopedKey(oldFactId), this.scopeId)
      .run();
    await this.upsertEdge({
      id: `edge-supersedes-${newFact.id}-${oldFactId}`,
      fromId: newFact.id,
      toId: oldFactId,
      relation: "SUPERSEDES",
      label: "supersedes",
      timestamp: newFact.timestamp,
    });
  }

  public async getFacts(filter?: {
    entityId?: string;
    predicate?: string;
    status?: Fact["status"];
  }): Promise<Fact[]> {
    const clauses: string[] = ["user_id = ?"];
    const params: unknown[] = [this.scopeId];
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
    const stmt = this.db.prepare(
      `SELECT * FROM facts WHERE ${clauses.join(" AND ")} ORDER BY timestamp DESC`
    );
    const { results } = await stmt.bind(...params).all<Record<string, unknown>>();
    return results.map((r) => ({
      id: this.unscopeKey(String(r.id)),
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

  public async resolveTruth(entityId: string, predicate: string) {
    const all = await this.getFacts({ entityId, predicate });
    const active = all.find((f) => f.status === "ACTIVE");
    const unknown = !active ? all.find((f) => f.status === "UNKNOWN") : undefined;
    const superseded = all.filter((f) => f.status === "SUPERSEDED");
    return { active, unknown, superseded };
  }

  public async upsertEdge(edge: GraphEdge): Promise<void> {
    await this.db
      .prepare(`
        INSERT INTO edges (id, user_id, from_id, to_id, relation, label, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET label = excluded.label, timestamp = excluded.timestamp
      `)
      .bind(
        this.scopedKey(edge.id),
        this.scopeId,
        edge.fromId,
        edge.toId,
        edge.relation,
        edge.label ?? null,
        edge.timestamp
      )
      .run();
  }

  public async getEdges(): Promise<GraphEdge[]> {
    const { results } = await this.db
      .prepare("SELECT * FROM edges WHERE user_id = ? ORDER BY timestamp DESC")
      .bind(this.scopeId)
      .all<Record<string, unknown>>();
    return results.map((r) => ({
      id: this.unscopeKey(String(r.id)),
      fromId: String(r.from_id),
      toId: String(r.to_id),
      relation: r.relation as GraphEdge["relation"],
      label: r.label ? String(r.label) : undefined,
      timestamp: String(r.timestamp),
    }));
  }

  public async upsertInvariant(rule: InvariantRule): Promise<void> {
    await this.db
      .prepare(`
        INSERT INTO invariants (
          id, user_id, code, name, description, severity, category, origin,
          active, target_entity_id, rule_spec_json, created_at, learned_from, false_positive_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, code) DO UPDATE SET
          name = excluded.name, description = excluded.description, severity = excluded.severity,
          active = excluded.active, target_entity_id = excluded.target_entity_id,
          rule_spec_json = excluded.rule_spec_json, learned_from = excluded.learned_from,
          false_positive_count = excluded.false_positive_count
      `)
      .bind(
        this.scopedKey(rule.id),
        this.scopeId,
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
      )
      .run();
  }

  private mergeScopedInvariants(
    rows: Record<string, unknown>[],
    onlyActive = false
  ): InvariantRule[] {
    const byCode = new Map<string, InvariantRule>();
    // Apply __core__ defaults first, then tenant-scoped overrides
    const sorted = [...rows].sort((a, b) => {
      const aCore = String(a.user_id) === "__core__" ? 0 : 1;
      const bCore = String(b.user_id) === "__core__" ? 0 : 1;
      return aCore - bCore;
    });
    for (const r of sorted) {
      const code = String(r.code);
      const rawId = String(r.id);
      const cleanId = rawId.startsWith("core::") ? rawId.slice(6) : this.unscopeKey(rawId);
      byCode.set(code, {
        id: cleanId,
        code,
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
      });
    }
    const merged = Array.from(byCode.values()).sort((a, b) => a.code.localeCompare(b.code));
    return onlyActive ? merged.filter((r) => r.active) : merged;
  }

  public async getInvariants(onlyActive = false): Promise<InvariantRule[]> {
    const { results } = await this.db
      .prepare("SELECT * FROM invariants WHERE user_id IN ('__core__', ?) ORDER BY code")
      .bind(this.scopeId)
      .all<Record<string, unknown>>();
    return this.mergeScopedInvariants(results, onlyActive);
  }

  public async upsertEpistemicQuestion(q: EpistemicQuestion): Promise<void> {
    await this.db
      .prepare(`
        INSERT INTO epistemic_questions (
          id, user_id, pr_number, invariant_code, unknown_fact_id, entity_id, predicate,
          owner_handle, owner_team, question, context_summary, options_json,
          status, resolved_option_id, resolved_by, resolved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status, resolved_option_id = excluded.resolved_option_id,
          resolved_by = excluded.resolved_by, resolved_at = excluded.resolved_at
      `)
      .bind(
        this.scopedKey(q.id),
        this.scopeId,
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
      )
      .run();
  }

  public async getEpistemicQuestions(status?: "OPEN" | "RESOLVED"): Promise<EpistemicQuestion[]> {
    const stmt = status
      ? this.db
          .prepare("SELECT * FROM epistemic_questions WHERE user_id = ? AND status = ? ORDER BY pr_number")
          .bind(this.scopeId, status)
      : this.db
          .prepare("SELECT * FROM epistemic_questions WHERE user_id = ? ORDER BY pr_number")
          .bind(this.scopeId);
    const { results } = await stmt.all<Record<string, unknown>>();
    return results.map((r) => ({
      id: this.unscopeKey(String(r.id)),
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

  public async getEpistemicQuestion(id: string): Promise<EpistemicQuestion | undefined> {
    const all = await this.getEpistemicQuestions();
    return all.find((q) => q.id === id);
  }

  public async saveEvaluation(result: EvaluationResult): Promise<void> {
    await this.db
      .prepare(`
        INSERT INTO evaluations (id, user_id, pr_number, pr_title, verdict, result_json, evaluated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          verdict = excluded.verdict, result_json = excluded.result_json, evaluated_at = excluded.evaluated_at
      `)
      .bind(
        this.scopedKey(result.id),
        this.scopeId,
        result.prNumber,
        result.prTitle,
        result.verdict,
        JSON.stringify(result),
        result.evaluatedAt
      )
      .run();
  }

  public async getRecentEvaluations(limit = 50): Promise<EvaluationResult[]> {
    const { results } = await this.db
      .prepare("SELECT result_json FROM evaluations WHERE user_id = ? ORDER BY evaluated_at DESC LIMIT ?")
      .bind(this.scopeId, limit)
      .all<{ result_json: string }>();
    return results.map((r) => JSON.parse(r.result_json) as EvaluationResult);
  }

  public async addDecision(entry: DecisionLogEntry): Promise<void> {
    await this.db
      .prepare(`
        INSERT INTO decisions (id, user_id, pr_number, decision_type, actor, summary, fact_id, invariant_code, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .bind(
        this.scopedKey(entry.id),
        this.scopeId,
        entry.prNumber,
        entry.decisionType,
        entry.actor,
        entry.summary,
        entry.factId ?? null,
        entry.invariantCode ?? null,
        entry.timestamp
      )
      .run();
  }

  public async getDecisions(): Promise<DecisionLogEntry[]> {
    const { results } = await this.db
      .prepare("SELECT * FROM decisions WHERE user_id = ? ORDER BY timestamp DESC")
      .bind(this.scopeId)
      .all<Record<string, unknown>>();
    return results.map((r) => ({
      id: this.unscopeKey(String(r.id)),
      prNumber: Number(r.pr_number),
      decisionType: r.decision_type as DecisionLogEntry["decisionType"],
      actor: String(r.actor),
      summary: String(r.summary),
      factId: r.fact_id ? String(r.fact_id) : undefined,
      invariantCode: r.invariant_code ? String(r.invariant_code) : undefined,
      timestamp: String(r.timestamp),
    }));
  }

  /** Fetches entire workspace bootstrap in ONE single D1 batch round-trip. */
  public async getBootstrapPayload(evalLimit = 50): Promise<{
    snapshot: TruthGraphSnapshot;
    evaluations: EvaluationResult[];
    reviewerConfig: ReviewerConfig;
  }> {
    const [
      entitiesRes,
      factsRes,
      edgesRes,
      invariantsRes,
      questionsRes,
      decisionsRes,
      evalsRes,
      configRes,
    ] = await this.db.batch([
      this.db.prepare("SELECT * FROM entities WHERE user_id = ? ORDER BY type, name").bind(this.scopeId),
      this.db.prepare("SELECT * FROM facts WHERE user_id = ? ORDER BY timestamp DESC").bind(this.scopeId),
      this.db.prepare("SELECT * FROM edges WHERE user_id = ? ORDER BY timestamp DESC").bind(this.scopeId),
      this.db.prepare("SELECT * FROM invariants WHERE user_id IN ('__core__', ?) ORDER BY code").bind(this.scopeId),
      this.db.prepare("SELECT * FROM epistemic_questions WHERE user_id = ? AND status = 'OPEN' ORDER BY pr_number").bind(this.scopeId),
      this.db.prepare("SELECT * FROM decisions WHERE user_id = ? ORDER BY timestamp DESC").bind(this.scopeId),
      this.db.prepare("SELECT result_json FROM evaluations WHERE user_id = ? ORDER BY evaluated_at DESC LIMIT ?").bind(this.scopeId, evalLimit),
      this.db.prepare("SELECT config_json FROM reviewer_config WHERE id = ?").bind(`cfg:${this.scopeId}`),
    ]);

    const entities: Entity[] = ((entitiesRes.results ?? []) as Record<string, unknown>[]).map((r) => ({
      id: this.unscopeKey(String(r.id)),
      name: String(r.name),
      type: r.type as Entity["type"],
      description: String(r.description),
      ownerHandle: r.owner_handle ? String(r.owner_handle) : undefined,
      metadata: r.metadata_json ? JSON.parse(String(r.metadata_json)) : undefined,
      createdAt: String(r.created_at),
    }));

    const facts: Fact[] = ((factsRes.results ?? []) as Record<string, unknown>[]).map((r) => ({
      id: this.unscopeKey(String(r.id)),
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

    const edges: GraphEdge[] = ((edgesRes.results ?? []) as Record<string, unknown>[]).map((r) => ({
      id: this.unscopeKey(String(r.id)),
      fromId: String(r.from_id),
      toId: String(r.to_id),
      relation: r.relation as GraphEdge["relation"],
      label: r.label ? String(r.label) : undefined,
      timestamp: String(r.timestamp),
    }));

    const invariants: InvariantRule[] = this.mergeScopedInvariants(
      (invariantsRes.results ?? []) as Record<string, unknown>[],
      false
    );

    const openQuestions: EpistemicQuestion[] = ((questionsRes.results ?? []) as Record<string, unknown>[]).map((r) => ({
      id: this.unscopeKey(String(r.id)),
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

    const decisions: DecisionLogEntry[] = ((decisionsRes.results ?? []) as Record<string, unknown>[]).map((r) => ({
      id: this.unscopeKey(String(r.id)),
      prNumber: Number(r.pr_number),
      decisionType: r.decision_type as DecisionLogEntry["decisionType"],
      actor: String(r.actor),
      summary: String(r.summary),
      factId: r.fact_id ? String(r.fact_id) : undefined,
      invariantCode: r.invariant_code ? String(r.invariant_code) : undefined,
      timestamp: String(r.timestamp),
    }));

    const evaluations: EvaluationResult[] = ((evalsRes.results ?? []) as { result_json: string }[]).map(
      (r) => JSON.parse(r.result_json) as EvaluationResult
    );

    let reviewerConfig: ReviewerConfig = { ...DEFAULT_REVIEWER_CONFIG };
    const cfgRows = (configRes.results ?? []) as { config_json: string }[];
    if (cfgRows[0]?.config_json) {
      try {
        reviewerConfig = JSON.parse(cfgRows[0].config_json) as ReviewerConfig;
      } catch {
        // fallback to default
      }
    }

    return {
      snapshot: { entities, facts, edges, invariants, openQuestions, decisions },
      evaluations,
      reviewerConfig,
    };
  }

  public async getSnapshot(): Promise<TruthGraphSnapshot> {
    const { snapshot } = await this.getBootstrapPayload(0);
    return snapshot;
  }
}

export async function getD1Store(db: D1Database, scopeId: string): Promise<D1TruthGraphStore> {
  const store = new D1TruthGraphStore(db, scopeId);
  await store.ensureInitialized();
  return store;
}

export async function evaluatePullRequestD1(
  store: D1TruthGraphStore,
  pr: PullRequestInput
): Promise<EvaluationResult> {
  const proofChain: ProofStep[] = [];
  const violations: InvariantViolation[] = [];
  const epistemicQuestions: EpistemicQuestion[] = [];
  const supersededFactsRejected: Fact[] = [];
  const fixPlan: string[] = [];

  const existingSvc = await store.getEntity(pr.serviceId);
  const ownerHandle = existingSvc?.ownerHandle ?? "@codeowners";
  if (!existingSvc) {
    await store.upsertEntity({
      id: pr.serviceId,
      name: pr.serviceId.replace(/^(svc:|ep:)/, ""),
      type: "service",
      description: "Discovered during PR evaluation",
      ownerHandle,
      createdAt: new Date().toISOString(),
    });
  }

  const signals = parseCodeSignalsEdge(pr.diffCode, pr.language, pr.filePath);
  if (signals.length === 0) {
    proofChain.push({
      anchor: "C1",
      title: "Edge AST Parse — No High-Risk Primitives Detected",
      detail: `Parsed ${pr.filePath} (${pr.language}). No cache writes, process-local locks, or retry loops detected.`,
      evidenceRef: pr.filePath,
      status: "SAFE",
    });
  } else {
    for (const sig of signals) {
      proofChain.push({
        anchor: "C1",
        title: `Extracted ${sig.kind}`,
        detail: `Detected \`${sig.snippet}\` inside \`${sig.symbol}\` (${sig.filePath}:${sig.line}).`,
        evidenceRef: `${sig.filePath}#L${sig.line}`,
        status: "FACT",
      });
    }
  }

  for (const sig of signals.filter((s) => s.kind === "CACHE_WRITE")) {
    const ttl = Number(sig.metadata.ttlSeconds ?? 0);
    const targetEntity = pr.endpointId ?? pr.serviceId;
    const fieldClassTruth = await store.resolveTruth(targetEntity, "field_class");
    supersededFactsRejected.push(...fieldClassTruth.superseded);
    const isAuthCritical =
      fieldClassTruth.active?.value === "auth_critical" || Boolean(sig.metadata.cachesAuthFields);

    if (isAuthCritical && ttl > 0 && !sig.metadata.publicProfileOnly) {
      const invPath = await store.resolveTruth(pr.serviceId, "redis_invalidation_on_revoke");
      if (invPath.active?.value === "false") {
        const proofSummary = `${sig.symbol}() caches auth-critical data (TTL=${ttl}s) with no revocation invalidation path → violates INV-04`;
        violations.push({
          invariantCode: "INV-04",
          invariantName: "Auth Consistency & Immediate Revocation",
          severity: "CRITICAL",
          filePath: sig.filePath,
          line: sig.line,
          symbol: sig.symbol,
          message: `Caching auth-critical data for ${ttl}s breaks immediate revocation.`,
          proofSummary,
        });
        proofChain.push({
          anchor: "C3",
          title: "Deterministic Violation: INV-04",
          detail: proofSummary,
          evidenceRef: `${sig.filePath}#L${sig.line}`,
          status: "VIOLATION",
        });
        fixPlan.push("Split cacheable public profile fields from live auth-critical permission queries.");
      } else if (invPath.active?.value !== "true") {
        const unknownFactId = invPath.unknown?.id ?? `fact-unknown-invalidation-${pr.serviceId}`;
        await store.upsertFact({
          id: unknownFactId,
          entityId: pr.serviceId,
          predicate: "redis_invalidation_on_revoke",
          value: "UNKNOWN",
          status: "UNKNOWN",
          confidence: 0,
          sourceType: "AST",
          sourceRef: `${sig.filePath}#L${sig.line}`,
          sourceLabel: "Unverified Invalidation Path",
          timestamp: new Date().toISOString(),
        });
        const q: EpistemicQuestion = {
          id: `eq-pr${pr.prNumber}-invalidation-${pr.serviceId}`,
          prNumber: pr.prNumber,
          invariantCode: "INV-04",
          unknownFactId,
          entityId: pr.serviceId,
          predicate: "redis_invalidation_on_revoke",
          ownerHandle,
          ownerTeam: "CODEOWNERS",
          question: `Does a permission-revocation path explicitly invalidate cached keys for \`${targetEntity}\`?`,
          contextSummary: `PR #${pr.prNumber} caches auth-sensitive data for ${ttl}s; invalidation path is UNKNOWN.`,
          status: "OPEN",
          options: [
            {
              id: "opt-no-invalidation",
              label: "No external invalidation exists — block auth caching",
              description: "Records false and compiles permanent invariant.",
              effectType: "BLOCK_AND_COMPILE_INVARIANT",
              resolvedValue: "false",
              compiledInvariant: {
                code: `INV-04-${pr.prNumber}`,
                name: `No Uninvalidated Cache on ${targetEntity}`,
                description: `Confirmed by ${ownerHandle}: no cache invalidation exists on revoke.`,
                category: "AUTH_CONSISTENCY",
                targetEntityId: targetEntity,
                ruleSpec: { signalKind: "CACHE_WRITE", forbidAuthCriticalCaching: true },
              },
            },
            {
              id: "opt-yes-invalidation",
              label: "Yes — revocation invalidates this cache key",
              description: "Records true and unblocks caching.",
              effectType: "CONFIRM_SAFE_AND_RECORD_FACT",
              resolvedValue: "true",
            },
          ],
        };
        await store.upsertEpistemicQuestion(q);
        epistemicQuestions.push(q);
        proofChain.push({
          anchor: "C6",
          title: "Epistemic Confidence Gate: UNVERIFIED_INVALIDATION_PATH",
          detail: `Escalated to ${ownerHandle} because revocation invalidation is UNKNOWN.`,
          evidenceRef: `${sig.filePath}#L${sig.line}`,
          status: "UNKNOWN",
        });
      }
    }
  }

  for (const sig of signals.filter((s) => s.kind === "LOCAL_LOCK")) {
    const replicaTruth = await store.resolveTruth(pr.serviceId, "service_replicas");
    supersededFactsRejected.push(...replicaTruth.superseded);
    if (replicaTruth.active && Number(replicaTruth.active.value) > 1) {
      const proofSummary = `${sig.symbol} uses ${String(sig.metadata.lockType)} on ${replicaTruth.active.value} replicas → violates INV-02`;
      violations.push({
        invariantCode: "INV-02",
        invariantName: "Cross-Replica Atomicity",
        severity: "CRITICAL",
        filePath: sig.filePath,
        line: sig.line,
        symbol: sig.symbol,
        message: `Process-local lock fails across ${replicaTruth.active.value} replicas.`,
        proofSummary,
      });
      proofChain.push({
        anchor: "C3",
        title: "Deterministic Violation: INV-02",
        detail: proofSummary,
        evidenceRef: `${sig.filePath}#L${sig.line}`,
        status: "VIOLATION",
      });
      fixPlan.push("Replace process-local lock with DB row-level locking or a distributed lease.");
    }
  }

  for (const sig of signals.filter((s) => s.kind === "AUTO_RETRY")) {
    const targetEntity = pr.endpointId ?? `ep:POST:${String(sig.metadata.targetUrl ?? "unknown")}`;
    const idemp = await store.resolveTruth(targetEntity, "endpoint_idempotent");
    if (idemp.active?.value === "false") {
      const proofSummary = `${sig.symbol}() retries non-idempotent endpoint ${targetEntity} → violates INV-07`;
      violations.push({
        invariantCode: "INV-07",
        invariantName: "Payment Retry Idempotency",
        severity: "CRITICAL",
        filePath: sig.filePath,
        line: sig.line,
        symbol: sig.symbol,
        message: `Automatic retries on non-idempotent ${targetEntity} risk duplicate charges.`,
        proofSummary,
      });
      proofChain.push({
        anchor: "C3",
        title: "Deterministic Violation: INV-07",
        detail: proofSummary,
        evidenceRef: `${sig.filePath}#L${sig.line}`,
        status: "VIOLATION",
      });
    }
  }

  const verdict: GateVerdict =
    violations.length > 0
      ? "BLOCK"
      : epistemicQuestions.length > 0
      ? "NEEDS_OWNER_VERIFICATION"
      : "APPROVE";

  const summary =
    verdict === "BLOCK"
      ? `Blocked merge: ${violations.length} deterministic invariant violation(s) proven.`
      : verdict === "NEEDS_OWNER_VERIFICATION"
      ? `Paused merge: ${epistemicQuestions.length} required graph fact(s) UNKNOWN.`
      : "Approved: zero deterministic invariant violations detected.";

  const result: EvaluationResult = {
    id: `eval-pr-${pr.prNumber}-${pr.filePath.replace(/[^a-zA-Z0-9]/g, "_")}`,
    prNumber: pr.prNumber,
    prTitle: pr.title,
    author: pr.author,
    repoFullName: pr.repoFullName,
    prUrl: pr.prUrl,
    serviceId: pr.serviceId,
    endpointId: pr.endpointId,
    filePath: pr.filePath,
    language: pr.language,
    diffCode: pr.diffCode,
    verdict,
    summary,
    signals,
    proofChain,
    violations,
    supersededFactsRejected,
    epistemicQuestions,
    fixPlan,
    ciCheckMarkdown: `<!-- invariantgate-check -->\n## InvariantGate — PR #${pr.prNumber}\n**${verdict}** — ${summary}`,
    evaluatedAt: new Date().toISOString(),
  };

  await store.saveEvaluation(result);
  return result;
}

export async function resolveEpistemicQuestionD1(
  store: D1TruthGraphStore,
  questionId: string,
  optionId: string,
  actor?: string
) {
  const question = await store.getEpistemicQuestion(questionId);
  if (!question) throw new Error(`Epistemic question not found: ${questionId}`);
  const option = question.options.find((o) => o.id === optionId);
  if (!option) throw new Error(`Option ${optionId} not found`);

  const resolvedBy = actor ?? question.ownerHandle;
  const now = new Date().toISOString();
  const newFactId = `fact-resolved-${question.id}-${Date.now()}`;

  await store.supersedeFact(question.unknownFactId, {
    id: newFactId,
    entityId: question.entityId,
    predicate: question.predicate,
    value: option.resolvedValue,
    status: "ACTIVE",
    confidence: 1.0,
    sourceType: "OWNER_DECISION",
    sourceRef: `pr://${question.prNumber}/owner-decision/${question.id}`,
    sourceLabel: `Owner Verification by ${resolvedBy}`,
    timestamp: now,
    notes: `${option.label} — ${option.description}`,
  });

  let compiledInvariantCode: string | undefined;
  if (option.effectType === "BLOCK_AND_COMPILE_INVARIANT" && option.compiledInvariant) {
    const ci = option.compiledInvariant;
    compiledInvariantCode = ci.code;
    await store.upsertInvariant({
      id: `inv-learned-${ci.code.toLowerCase()}`,
      code: ci.code,
      name: ci.name,
      description: ci.description,
      severity: "CRITICAL",
      category: ci.category,
      origin: "OWNER_CONFIRMED",
      active: true,
      targetEntityId: ci.targetEntityId,
      ruleSpec: ci.ruleSpec,
      createdAt: now,
      learnedFrom: `PR #${question.prNumber} decision by ${resolvedBy}`,
      falsePositiveCount: 0,
    });
  }

  const updatedQuestion: EpistemicQuestion = {
    ...question,
    status: "RESOLVED",
    resolvedOptionId: option.id,
    resolvedBy,
    resolvedAt: now,
  };
  await store.upsertEpistemicQuestion(updatedQuestion);
  await store.addDecision({
    id: `dec-${Date.now()}`,
    prNumber: question.prNumber,
    decisionType: "OWNER_VERIFICATION",
    actor: resolvedBy,
    summary: option.label,
    factId: newFactId,
    invariantCode: compiledInvariantCode,
    timestamp: now,
  });

  return { question: updatedQuestion, newFactId, compiledInvariantCode };
}
