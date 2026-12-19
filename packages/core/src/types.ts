export type AnchorId = "C1" | "C2" | "C3" | "C4" | "C5" | "C6" | "C7";

export type EntityType =
  | "service"
  | "endpoint"
  | "function"
  | "cache"
  | "external_service"
  | "owner"
  | "document";

export interface Entity {
  id: string;
  name: string;
  type: EntityType;
  description: string;
  ownerHandle?: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export type FactStatus = "ACTIVE" | "SUPERSEDED" | "UNKNOWN";

export type SourceType =
  | "AST"
  | "K8S_YAML"
  | "SLACK"
  | "ADR"
  | "README"
  | "CODEOWNERS"
  | "OWNER_DECISION"
  | "INCIDENT_POSTMORTEM";

export interface Fact {
  id: string;
  entityId: string;
  predicate: string;
  value: string;
  status: FactStatus;
  confidence: number;
  sourceType: SourceType;
  sourceRef: string;
  sourceLabel: string;
  commitHash?: string;
  timestamp: string;
  supersededByFactId?: string;
  notes?: string;
}

export type EdgeRelation =
  | "SUPERSEDES"
  | "CALLS"
  | "OWNS"
  | "DEPLOYED_ON"
  | "INVALIDATES"
  | "CONTAINS"
  | "GOVERNED_BY";

export interface GraphEdge {
  id: string;
  fromId: string;
  toId: string;
  relation: EdgeRelation;
  label?: string;
  timestamp: string;
}

export type InvariantOrigin = "CORE" | "OWNER_CONFIRMED" | "LEARNED_FROM_INCIDENT";

export interface InvariantRule {
  id: string;
  code: string;
  name: string;
  description: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM";
  category: "CONCURRENCY" | "AUTH_CONSISTENCY" | "IDEMPOTENCY" | "CONTRACT" | "CUSTOM";
  origin: InvariantOrigin;
  active: boolean;
  targetEntityId?: string;
  ruleSpec: Record<string, unknown>;
  createdAt: string;
  learnedFrom?: string;
  falsePositiveCount: number;
}

export type SignalKind =
  | "CACHE_WRITE"
  | "LOCAL_LOCK"
  | "AUTO_RETRY"
  | "REPLICA_CONFIG"
  | "FIELD_CLASSIFICATION"
  | "SAFE_OPTIMIZATION"
  | "SQL_INJECTION"
  | "MISSING_AUTHZ";

export interface ResolvedTruth {
  active?: Fact;
  unknown?: Fact;
  superseded: Fact[];
  conflictingActive: Fact[];
  hasConflict: boolean;
}

export interface ExtractedSignal {
  id: string;
  kind: SignalKind;
  parser: "tree-sitter" | "edge-heuristic" | "text-grounder" | "llm-grounder";
  language: string;
  filePath: string;
  line: number;
  endLine: number;
  symbol: string;
  snippet: string;
  metadata: Record<string, unknown>;
}

export interface ProofStep {
  anchor: AnchorId;
  title: string;
  detail: string;
  evidenceRef?: string;
  status: "FACT" | "SUPERSEDED_IGNORED" | "VIOLATION" | "UNKNOWN" | "ACTION" | "LEARNED" | "SAFE";
}

export interface EpistemicOption {
  id: string;
  label: string;
  description: string;
  effectType: "BLOCK_AND_COMPILE_INVARIANT" | "CONFIRM_SAFE_AND_RECORD_FACT";
  resolvedValue: string;
  compiledInvariant?: {
    code: string;
    name: string;
    description: string;
    category: InvariantRule["category"];
    targetEntityId: string;
    ruleSpec: Record<string, unknown>;
  };
}

export interface EpistemicQuestion {
  id: string;
  prNumber: number;
  invariantCode: string;
  unknownFactId: string;
  entityId: string;
  predicate: string;
  ownerHandle: string;
  ownerTeam: string;
  question: string;
  contextSummary: string;
  options: EpistemicOption[];
  status: "OPEN" | "RESOLVED";
  resolvedOptionId?: string;
  resolvedBy?: string;
  resolvedAt?: string;
}

export interface InvariantViolation {
  invariantCode: string;
  invariantName: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM";
  filePath: string;
  line: number;
  symbol: string;
  message: string;
  proofSummary: string;
}

export type GateVerdict = "APPROVE" | "BLOCK" | "NEEDS_OWNER_VERIFICATION";

export interface PullRequestInput {
  prNumber: number;
  title: string;
  author: string;
  description: string;
  repoFullName?: string;
  prUrl?: string;
  serviceId: string;
  endpointId?: string;
  filePath: string;
  language: "typescript" | "javascript" | "java" | "yaml";
  testsPassingSummary?: string;
  diffCode: string;
  slackOrAdrNotes?: Array<{
    sourceType: "SLACK" | "ADR" | "README";
    sourceRef: string;
    sourceLabel: string;
    text: string;
  }>;
}

export interface PreMergeCheck {
  id: string;
  name: string;
  status: "PASS" | "FAIL" | "WARN";
  detail: string;
}

export interface EvaluationResult {
  id: string;
  prNumber: number;
  prTitle: string;
  author: string;
  repoFullName?: string;
  prUrl?: string;
  serviceId: string;
  endpointId?: string;
  filePath: string;
  language: "typescript" | "javascript" | "java" | "yaml" | "rust" | "python" | "go" | "text";
  diffCode: string;
  verdict: GateVerdict;
  deterministicVerdict?: GateVerdict;
  reviewRecommendation?: "APPROVE" | "COMMENT" | "REQUEST_CHANGES";
  reviewRecommendationReason?: string;
  summary: string;
  aiSummary?: string;
  aiModel?: string;
  aiWalkthrough?: Array<{ file: string; summary: string }>;
  aiHighlights?: string[];
  aiIssues?: Array<{
    path: string;
    line: number;
    severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
    category?: string;
    ruleId?: string;
    title: string;
    comment: string;
    suggestion?: string;
  }>;
  preMergeChecks?: PreMergeCheck[];
  fixAllPrompt?: string;
  reviewMeta?: {
    filesReviewed: number;
    filesIgnored: number;
    chunksProcessed?: number;
    model?: string;
  };
  signals: ExtractedSignal[];
  proofChain: ProofStep[];
  violations: InvariantViolation[];
  supersededFactsRejected: Fact[];
  epistemicQuestions: EpistemicQuestion[];
  fixPlan: string[];
  ciCheckMarkdown: string;
  evaluatedAt: string;
}

export interface DecisionLogEntry {
  id: string;
  prNumber: number;
  decisionType: "OWNER_VERIFICATION" | "FALSE_POSITIVE_OVERRIDE" | "INCIDENT_COMPILED";
  actor: string;
  summary: string;
  factId?: string;
  invariantCode?: string;
  timestamp: string;
}

export interface TruthGraphSnapshot {
  entities: Entity[];
  facts: Fact[];
  edges: GraphEdge[];
  invariants: InvariantRule[];
  openQuestions: EpistemicQuestion[];
  decisions: DecisionLogEntry[];
}
