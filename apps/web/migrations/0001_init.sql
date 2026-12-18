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
  notes TEXT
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

CREATE TABLE IF NOT EXISTS reviewer_config (
  id TEXT PRIMARY KEY,
  config_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
